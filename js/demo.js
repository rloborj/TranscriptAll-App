/**
 * TranscriptAll — Modo de demonstração.
 *
 * Carrega assets/sample-16k.wav (fala em português gerada localmente) e o
 * alimenta no mesmo segmentador usado na captura ao vivo, apenas mais rápido,
 * para validar todo o pipeline sem precisar compartilhar uma tela.
 */

const CHUNK = 1600; // 100 ms @ 16 kHz

/** Busca e decodifica o WAV de exemplo em Float32 mono @ 16 kHz. */
export async function loadDemoAudio() {
  const response = await fetch('assets/sample-16k.wav');
  if (!response.ok) throw new Error(`Arquivo de exemplo não encontrado (${response.status}).`);

  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const audioBuffer = await ctx.decodeAudioData(await response.arrayBuffer());
    return audioBuffer.getChannelData(0).slice(0);
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Alimenta o segmentador com o PCM de exemplo.
 * @param {Float32Array} pcm
 * @param {import('./vad.js').Segmenter} segmenter
 * @param {{speed?: number, onDone?: () => void}} [options]
 * @returns {{stop: () => void}}
 */
export function startDemoFeed(pcm, segmenter, { speed = 3, onDone } = {}) {
  let offset = 0;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    if (offset >= pcm.length) {
      clearInterval(timer);
      segmenter.flush();
      onDone?.();
      return;
    }
    segmenter.push(pcm.subarray(offset, offset + CHUNK));
    offset += CHUNK;
  }, Math.max(8, 100 / speed));

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
