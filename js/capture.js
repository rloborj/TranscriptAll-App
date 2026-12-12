/**
 * TranscriptAll — Captura de áudio da reunião.
 *
 * Usa getDisplayMedia para obter o áudio de:
 *  - 'meet'   → áudio da aba do Google Meet (o usuário marca "Compartilhar áudio da aba")
 *  - 'system' → áudio do sistema (Teams/Zoom desktop; "Compartilhar som do sistema")
 *
 * O áudio é entregue em blocos Float32 @ 16 kHz no evento 'chunk'.
 * Eventos: 'chunk' (Float32Array), 'ended' (usuário parou de compartilhar), 'error'.
 */

const TARGET_RATE = 16000;

export class AudioCapture extends EventTarget {
  #stream = null;
  #ctx = null;
  #nodes = [];
  #onTrackEnded = null;

  /** true enquanto houver captura ativa */
  get live() {
    return !!this.#stream;
  }

  /** MediaStream original da captura (vídeo + áudio) — usado pela gravação. */
  get mediaStream() {
    return this.#stream;
  }

  /**
   * Inicia a captura.
   * @param {'meet'|'system'} source
   * @param {{video?: boolean}} [options] video: true aumenta o frameRate
   *   (para a gravação do vídeo da chamada)
   * @returns {Promise<{label: string, hasVideo: boolean}>}
   */
  async start(source, options = {}) {
    if (this.#stream) throw this.#err('busy', 'Já existe uma captura ativa.');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw this.#err(
        'unsupported',
        'Este navegador não suporta captura de tela/áudio. Use o Google Chrome ou Microsoft Edge.',
      );
    }

    const audio = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };
    if (source === 'system') {
      // Necessário para que o Chrome ofereça a opção de som do sistema
      audio.systemAudio = 'include';
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        // Com gravação de vídeo pedimos mais frames; sem, bastam ~5 fps
        // (só usamos o vídeo como "fonte" da captura de áudio).
        video: options.video
          ? { frameRate: { ideal: 30, max: 30 } }
          : { frameRate: { ideal: 5 } },
        audio,
      });
    } catch (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) {
        throw this.#err('cancelled', 'Compartilhamento cancelado.', e);
      }
      throw this.#err('capture', `Não foi possível iniciar a captura: ${e?.message ?? e}`, e);
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      throw this.#err(
        'no-audio',
        'Nenhum áudio foi compartilhado. Na janela do navegador, marque a opção de áudio — ' +
          'para aba: “Compartilhar áudio da aba”; para tela/janela: “Compartilhar som do sistema” ' +
          '(se não aparecer, compartilhe a tela inteira).',
      );
    }

    this.#stream = stream;

    // Contexto já em 16 kHz: o navegador resampleia a fonte automaticamente.
    const ctx = new AudioContext({ sampleRate: TARGET_RATE, latencyHint: 'interactive' });
    this.#ctx = ctx;

    try {
      await ctx.audioWorklet.addModule('js/worklet.js');
    } catch (e) {
      this.stop();
      throw this.#err('worklet', `Falha ao carregar o processador de áudio: ${e?.message ?? e}`, e);
    }

    const sourceNode = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'capture-processor');
    const sink = ctx.createGain();
    sink.gain.value = 0; // mantém o grafo ativo sem reproduzir o áudio

    worklet.port.onmessage = (event) => {
      this.dispatchEvent(new CustomEvent('chunk', { detail: event.data }));
    };

    sourceNode.connect(worklet);
    worklet.connect(sink);
    sink.connect(ctx.destination);

    this.#nodes = [sourceNode, worklet, sink];

    // O usuário pode encerrar o compartilhamento pela barra do navegador
    this.#onTrackEnded = () => {
      this.stop();
      this.dispatchEvent(new CustomEvent('ended'));
    };
    audioTracks[0].addEventListener('ended', this.#onTrackEnded);

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        /* ignora: alguns navegadores exigem gesto, já tivemos um */
      }
    }

    const videoTrack = stream.getVideoTracks()[0];
    return {
      label: audioTracks[0].label || (source === 'system' ? 'áudio do sistema' : 'áudio da aba'),
      hasVideo: !!videoTrack,
    };
  }

  /** Encerra a captura e libera recursos. */
  stop() {
    const track = this.#stream?.getAudioTracks?.()[0];
    if (track && this.#onTrackEnded) track.removeEventListener('ended', this.#onTrackEnded);

    for (const node of this.#nodes) {
      try {
        node.disconnect();
      } catch {
        /* já desconectado */
      }
    }
    this.#nodes = [];

    if (this.#ctx && this.#ctx.state !== 'closed') {
      this.#ctx.close().catch(() => {});
    }
    this.#ctx = null;

    if (this.#stream) {
      this.#stream.getTracks().forEach((t) => t.stop());
      this.#stream = null;
    }
    this.#onTrackEnded = null;
  }

  #err(code, message, cause) {
    const error = new Error(message);
    error.code = code;
    error.cause = cause;
    return error;
  }
}
