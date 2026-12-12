/**
 * TranscriptAll — AudioWorklet de captura.
 * Recebe o áudio do compartilhamento de tela/aba (resampledo pelo AudioContext
 * para 16 kHz) e envia blocos de 100 ms (1600 amostras) para a thread principal.
 *
 * Este arquivo é carregado com audioWorklet.addModule() — não é um ES module.
 */

const CHUNK_SAMPLES = 1600; // 100 ms @ 16 kHz

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(CHUNK_SAMPLES);
    this.len = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;

    const channel = input[0];
    let offset = 0;

    while (offset < channel.length) {
      const take = Math.min(this.buffer.length - this.len, channel.length - offset);
      this.buffer.set(channel.subarray(offset, offset + take), this.len);
      this.len += take;
      offset += take;

      if (this.len === this.buffer.length) {
        // Cópia nova a cada bloco (o array é transferido para a thread principal).
        this.port.postMessage(this.buffer.slice(0));
        this.len = 0;
      }
    }

    return true; // mantém o processador vivo
  }
}

registerProcessor('capture-processor', CaptureProcessor);
