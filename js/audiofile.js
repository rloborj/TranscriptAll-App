/**
 * TranscriptAll — Áudio gravado.
 *
 * Carrega um arquivo de áudio escolhido pelo usuário (wav, mp3, m4a, ogg…),
 * decodifica para mono 16 kHz e o alimenta no mesmo segmentador usado na
 * captura ao vivo — com controle de fila, para transcrever gravações de
 * reuniões sem precisar compartilhar tela nem aba.
 */

import { looksLikeIsoBmff, decodeIsoBmff } from './m4adecoder.js';

const SAMPLE_RATE = 16000;
const CHUNK = 1600; // 100 ms @ 16 kHz
const PUSH_STEPS = 5; // até 500 ms de áudio por passo
const TICK_MS = 60; // cadência do alimentador
const MAX_FILE_BYTES = 400 * 1024 * 1024;
const MIN_DURATION_S = 0.3;

const MSG_ERRO_FORMATO =
  'Não foi possível decodificar o áudio. Formatos que sempre funcionam: wav, mp3, ogg, flac e m4a (AAC). ' +
  'Se persistir, o arquivo pode estar corrompido ou protegido.';

/** Mixdown de um AudioBuffer para mono. */
function toMono(audioBuffer) {
  if (audioBuffer.numberOfChannels === 1) return audioBuffer.getChannelData(0).slice(0);
  const n = audioBuffer.length;
  const pcm = new Float32Array(n);
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const channel = audioBuffer.getChannelData(c);
    for (let i = 0; i < n; i++) pcm[i] += channel[i];
  }
  const gain = 1 / audioBuffer.numberOfChannels;
  for (let i = 0; i < n; i++) pcm[i] *= gain;
  return pcm;
}

/** Reamostra PCM mono para 16 kHz (resampling correto via OfflineAudioContext). */
async function resampleTo16k(pcm, rate) {
  if (rate === SAMPLE_RATE) return pcm;

  if (rate < 8000 || rate > 96000) {
    // Fora da faixa de AudioContext: interpolação linear (caso raro).
    const outLen = Math.ceil((pcm.length * SAMPLE_RATE) / rate);
    const out = new Float32Array(outLen);
    const ratio = rate / SAMPLE_RATE;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const a = pcm[Math.min(i0, pcm.length - 1)];
      const b = pcm[Math.min(i0 + 1, pcm.length - 1)];
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  const offline = new OfflineAudioContext(
    1,
    Math.ceil((pcm.length * SAMPLE_RATE) / rate),
    SAMPLE_RATE,
  );
  const buffer = offline.createBuffer(1, pcm.length, rate);
  buffer.copyToChannel(pcm, 0);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice(0);
}

/**
 * Decodifica um arquivo de áudio do usuário em Float32 mono @ 16 kHz.
 *
 * Plano A: decodeAudioData (rápido — wav/mp3/ogg/flac/m4a AAC…).
 * Plano B: se recusar um MP4/M4A, demuxa com WebCodecs (AudioDecoder),
 *          que aceita variações como HE-AAC.
 *
 * @param {File} file
 * @returns {Promise<{pcm: Float32Array, duration: number}>}
 */
export async function loadAudioFile(file) {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('Arquivo muito grande (máximo 400 MB).');
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    let pcm = null;
    let duration = 0;

    try {
      // decodeAudioData desanexa o ArrayBuffer: passa uma cópia.
      const audioBuffer = await ctx.decodeAudioData(bytes.slice().buffer);
      pcm = toMono(audioBuffer);
      duration = audioBuffer.duration;
    } catch (primaryError) {
      console.warn('[TranscriptAll] decodeAudioData recusou o arquivo; tentando WebCodecs:', primaryError);

      if (!looksLikeIsoBmff(bytes)) throw new Error(MSG_ERRO_FORMATO);
      try {
        const decoded = await decodeIsoBmff(bytes);
        duration = decoded.pcm.length / decoded.sampleRate;
        pcm = await resampleTo16k(decoded.pcm, decoded.sampleRate);
      } catch (fallbackError) {
        console.warn('[TranscriptAll] WebCodecs também falhou:', fallbackError);
        throw new Error(MSG_ERRO_FORMATO);
      }
    }

    if (duration < MIN_DURATION_S || pcm.length === 0) {
      throw new Error('O arquivo é muito curto para transcrever.');
    }
    return { pcm, duration };
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Alimenta o segmentador com o PCM do arquivo, mais rápido que o tempo real,
 * mas parando quando a fila do transcritor está cheia (evita descartes).
 *
 * @param {Float32Array} pcm
 * @param {import('./vad.js').Segmenter} segmenter
 * @param {{canPush?: () => boolean, onProgress?: (fraction: number) => void, onDone?: () => void}} [options]
 * @returns {{stop: () => void}}
 */
export function startFileFeed(pcm, segmenter, { canPush = () => true, onProgress, onDone } = {}) {
  let offset = 0;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;

    if (offset >= pcm.length) {
      clearInterval(timer);
      segmenter.flush();
      onProgress?.(1);
      onDone?.();
      return;
    }

    if (!canPush()) return; // fila ocupada: avança só na próxima batida

    for (let step = 0; step < PUSH_STEPS && offset < pcm.length; step++) {
      segmenter.push(pcm.subarray(offset, offset + CHUNK));
      offset += CHUNK;
    }
    onProgress?.(offset / pcm.length);
  }, TICK_MS);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
