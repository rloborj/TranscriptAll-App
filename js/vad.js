/**
 * TranscriptAll — Segmentador de fala (VAD por energia).
 *
 * Recebe PCM mono @ 16 kHz em blocos, detecta limites de fala usando limiar
 * adaptativo de energia e emite o evento 'segment' com:
 *   detail: { t0, t1, pcm }   (t0/t1 em segundos na linha do tempo da captura)
 *
 * Ajustes principais (ms):
 *  - 240 ms de pré-rolagem antes do início da fala
 *  - 260 ms de fala confirmada para abrir um trecho
 *  - 600 ms de silêncio para encerrar
 *  - 12 s: corte forçado (mantém a latência baixa)
 *  - trechos com menos de 350 ms são descartados
 */

const SR = 16000;             // taxa de amostragem (fixa pelo AudioContext)
const FRAME = 320;            // 20 ms por frame
const PRE_FRAMES = 12;        // 240 ms de pré-rolagem
const CONFIRM_FRAMES = 13;    // 260 ms de fala para confirmar início
const HANG_FRAMES = 30;       // 600 ms de silêncio para encerrar
const TRIM_FRAMES = 5;        // 100 ms de cauda após a última fala
const MIN_SAMPLES = Math.round(0.35 * SR);
const MAX_SEG_SAMPLES = Math.round(12 * SR);

const NOISE_FLOOR_MIN = 0.0015;
const NOISE_FLOOR_INIT = 0.004;
const THR_MIN = 0.012;
const THR_MAX = 0.15;

export class Segmenter extends EventTarget {
  constructor() {
    super();
    this.reset();
  }

  reset() {
    /** Estado do fluxo: 'silence' | 'confirm' | 'speaking' */
    this.state = 'silence';
    /** Amostras consumidas na linha do tempo (inclui períodos mutados) */
    this.timeline = 0;
    /** Índice global de frames processados */
    this.frames = 0;
    /** Nível suavizado (RMS) para o medidor da UI */
    this.level = 0;
    /** Piso de ruído adaptativo */
    this.noiseFloor = NOISE_FLOOR_INIT;
    /** Quando true, os frames entram como silêncio (pausa) mas a linha do tempo avança */
    this.muted = false;

    this.tail = [];        // últimos frames (pré-rolagem)
    this.preRoll = null;   // snapshot do pré-rolagem no início da fala
    this.runFrames = null; // frames acumulados durante a confirmação
    this.runStart = 0;
    this.segFrames = null;
    this.segStartFrame = 0;
    this.lastSpeech = -1;
    this.silenceRun = 0;
    this.skipPreRoll = false; // após corte forçado: não reutilizar pré-rolagem

    this.carry = new Float32Array(0);
  }

  /** Segundos já consumidos na linha do tempo. */
  get seconds() {
    return this.timeline / SR;
  }

  /** Nível do áudio em % (0–100) para o medidor. */
  get levelPct() {
    return Math.min(100, Math.round(this.level * 300));
  }

  /**
   * Alimenta o segmentador com PCM mono @ 16 kHz.
   * @param {Float32Array} data
   */
  push(data) {
    if (!data || data.length === 0) return;

    let input = data;
    if (this.carry.length > 0) {
      const merged = new Float32Array(this.carry.length + data.length);
      merged.set(this.carry, 0);
      merged.set(data, this.carry.length);
      input = merged;
    }

    let offset = 0;
    while (input.length - offset >= FRAME) {
      this.#onFrame(input.subarray(offset, offset + FRAME));
      this.timeline += FRAME;
      offset += FRAME;
    }

    const rest = input.length - offset;
    this.carry = rest > 0 ? input.slice(offset) : new Float32Array(0);
  }

  /**
   * Encerra o que estiver aberto (usado ao parar a captura).
   */
  flush() {
    if (this.state === 'speaking') {
      this.#close(false);
    }
    // 'confirm' (menos de 260 ms de fala) é apenas descartado
    this.state = 'silence';
    this.preRoll = null;
    this.runFrames = null;
    this.carry = new Float32Array(0);
  }

  // ------------------------------------------------------------------

  #onFrame(frame) {
    const idx = this.frames++;

    let rms = 0;
    if (!this.muted) {
      let sum = 0;
      for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
      rms = Math.sqrt(sum / frame.length);
    }
    this.level = this.level * 0.75 + rms * 0.25;

    const threshold = Math.max(THR_MIN, Math.min(THR_MAX, this.noiseFloor * 3));
    if (rms < threshold) {
      this.noiseFloor = Math.max(NOISE_FLOOR_MIN, this.noiseFloor * 0.97 + rms * 0.03);
    }
    const speech = rms > threshold;

    switch (this.state) {
      case 'silence': {
        if (speech) {
          if (this.skipPreRoll) {
            // Retoma imediatamente após um corte forçado (sem lacuna)
            this.skipPreRoll = false;
            this.segStartFrame = idx;
            this.segFrames = [frame];
            this.lastSpeech = idx;
            this.silenceRun = 0;
            this.state = 'speaking';
          } else {
            this.preRoll = this.tail.slice(); // fala começa agora: guarda o que veio antes
            this.runFrames = [frame];
            this.runStart = idx;
            this.state = 'confirm';
          }
        }
        this.#pushTail(frame);
        break;
      }

      case 'confirm': {
        this.#pushTail(frame);
        if (speech) {
          this.runFrames.push(frame);
          if (this.runFrames.length >= CONFIRM_FRAMES) {
            this.segStartFrame = this.runStart - this.preRoll.length;
            this.segFrames = this.preRoll.concat(this.runFrames);
            this.lastSpeech = idx;
            this.silenceRun = 0;
            this.state = 'speaking';
            this.preRoll = null;
            this.runFrames = null;
          }
        } else {
          // Muito curto: aborta
          this.state = 'silence';
          this.preRoll = null;
          this.runFrames = null;
        }
        break;
      }

      case 'speaking': {
        this.segFrames.push(frame);
        if (speech) {
          this.lastSpeech = idx;
          this.silenceRun = 0;
        } else {
          this.silenceRun++;
        }

        if (this.silenceRun >= HANG_FRAMES) {
          this.#close(false);
        } else if (this.segFrames.length * FRAME >= MAX_SEG_SAMPLES) {
          // Corte forçado: mantém tudo e continua o próximo trecho sem pré-rolagem
          this.#close(true);
          this.skipPreRoll = true;
        }
        break;
      }
    }
  }

  #pushTail(frame) {
    this.tail.push(frame);
    if (this.tail.length > PRE_FRAMES) this.tail.shift();
  }

  #close(force) {
    const segStartFrame = this.segStartFrame;
    let frames = this.segFrames;
    const lastSpeech = this.lastSpeech;

    this.state = 'silence';
    this.segFrames = null;
    this.silenceRun = 0;
    this.preRoll = null;
    this.runFrames = null;

    if (!frames) return;

    if (!force && lastSpeech >= 0) {
      // Remove silêncio final (mantém 100 ms de cauda)
      const keep = lastSpeech - segStartFrame + TRIM_FRAMES;
      if (keep + 1 < frames.length) {
        frames = frames.slice(0, Math.max(0, keep + 1));
      }
    }

    let total = 0;
    for (const f of frames) total += f.length;
    if (total < MIN_SAMPLES) return;

    const pcm = new Float32Array(total);
    let offset = 0;
    for (const f of frames) {
      pcm.set(f, offset);
      offset += f.length;
    }

    const t0 = (segStartFrame * FRAME) / SR;
    this.dispatchEvent(
      new CustomEvent('segment', {
        detail: { t0, t1: t0 + pcm.length / SR, pcm },
      }),
    );
  }
}
