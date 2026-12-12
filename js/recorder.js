/**
 * TranscriptAll — Gravação de vídeo da chamada (MediaRecorder).
 *
 * Grava a captura de tela/aba (vídeo + áudio da reunião) enquanto a
 * transcrição ao vivo roda, e devolve um Blob para download ao parar.
 *
 * Formatos candidatos testados em tempo de execução com
 * MediaRecorder.isTypeSupported; a recomendação é o primeiro suportado
 * nesta ordem: MP4 (compatibilidade total) → WebM VP9 → WebM VP8.
 *
 * O MP4 usa `avc3` (parameter sets in-band) em vez de `avc1`: a captura de
 * tela pode mudar de resolução no meio da gravação e o avc1 dispara o erro
 * "codec description is not supposed to change during the entire recording"
 * na página de erros da extensão.
 */

export const VIDEO_FORMATS = [
  {
    id: 'mp4',
    label: 'MP4 · H.264 + AAC',
    mime: 'video/mp4;codecs=avc3.42E01E,mp4a.40.2',
    ext: 'mp4',
    desc: 'abre em qualquer aparelho, player e editor (Windows, celular, PowerPoint, WhatsApp)',
  },
  {
    id: 'webm-vp9',
    label: 'WebM · VP9 + Opus',
    mime: 'video/webm;codecs=vp9,opus',
    ext: 'webm',
    desc: 'melhor qualidade por MB, padrão dos navegadores e editores modernos',
  },
  {
    id: 'webm-vp8',
    label: 'WebM · VP8 + Opus',
    mime: 'video/webm;codecs=vp8,opus',
    ext: 'webm',
    desc: 'compatibilidade máxima com editores antigos (qualidade um pouco menor)',
  },
];

/**
 * Testa quais formatos o navegador suporta e marca o recomendado.
 * @returns {(typeof VIDEO_FORMATS)[number] & {supported: boolean, recommended?: boolean}[]}
 */
export function detectFormats() {
  const hasRecorder = typeof MediaRecorder !== 'undefined';
  const list = VIDEO_FORMATS.map((f) => ({
    ...f,
    supported: hasRecorder && MediaRecorder.isTypeSupported(f.mime),
  }));
  const recommended = list.find((f) => f.supported);
  if (recommended) recommended.recommended = true;
  return list;
}

/**
 * Gravador de vídeo de um MediaStream (captura de tela com áudio).
 * Eventos: 'stop' ({blob}) · 'error' ({error})
 */
export class VideoRecorder extends EventTarget {
  #mr;
  #chunks = [];
  #blob = null;
  #startedAt = 0;
  #pausedAt = 0;
  #pausedMs = 0;

  /**
   * @param {MediaStream} stream vídeo + áudio da captura
   * @param {string} mimeType formato escolhido (ex.: 'video/mp4;codecs=…')
   */
  constructor(stream, mimeType) {
    super();
    this.#mr = new MediaRecorder(
      stream,
      mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : undefined,
    );

    this.#mr.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) this.#chunks.push(event.data);
    };
    this.#mr.onstop = () => {
      this.#blob = new Blob(this.#chunks, {
        type: this.#mr.mimeType || mimeType || 'video/webm',
      });
      this.dispatchEvent(new CustomEvent('stop', { detail: { blob: this.#blob } }));
    };
    this.#mr.onerror = (event) => {
      this.dispatchEvent(
        new CustomEvent('error', {
          detail: event.error || new Error('Falha durante a gravação do vídeo.'),
        }),
      );
    };
  }

  /** MIME real usado pelo navegador. */
  get mimeType() {
    return this.#mr.mimeType || '';
  }

  /** true enquanto grava (inclusive pausada). */
  get recording() {
    return this.#mr.state === 'recording' || this.#mr.state === 'paused';
  }

  get paused() {
    return this.#mr.state === 'paused';
  }

  /** Tempo total já gravado (ms), descontando pausas. */
  get elapsedMs() {
    if (!this.#startedAt) return 0;
    const end = this.#pausedAt || Date.now();
    return Math.max(0, end - this.#startedAt - this.#pausedMs);
  }

  /** Inicia a gravação (lança se o formato for recusado). */
  start() {
    if (this.#startedAt) throw new Error('Gravação já iniciada.');
    this.#startedAt = Date.now();
    this.#mr.start(1000); // pede dados a cada 1 s (protege em caso de queda)
  }

  pause() {
    if (this.#mr.state === 'recording') {
      this.#pausedAt = Date.now();
      this.#mr.pause();
    }
  }

  resume() {
    if (this.#mr.state === 'paused') {
      this.#pausedMs += Date.now() - this.#pausedAt;
      this.#pausedAt = 0;
      this.#mr.resume();
    }
  }

  /**
   * Finaliza a gravação e resolve com o Blob completo.
   * Se o navegador já tiver parado sozinho (fim do compartilhamento),
   * devolve o blob já montado.
   * @returns {Promise<Blob|null>}
   */
  stop() {
    return new Promise((resolve) => {
      if (this.#blob) {
        resolve(this.#blob);
        return;
      }
      if (!this.#startedAt) {
        resolve(null); // nunca chegou a iniciar
        return;
      }
      let settled = false;
      const done = (blob) => {
        if (settled) return;
        settled = true;
        resolve(blob);
      };
      this.addEventListener('stop', (event) => done(event.detail.blob), { once: true });
      if (this.#mr.state !== 'inactive') {
        try {
          this.#mr.stop();
        } catch {
          done(null);
          return;
        }
      }
      // Rede de segurança: some navegadores podem não emitir 'stop'.
      setTimeout(() => done(this.#blob), 4000);
    });
  }
}
