/**
 * TranscriptAll — Transcritor com IA (Whisper local ou Gemini na nuvem).
 *
 * Dois backends trocáveis pelo seletor de modelo:
 *  - Whisper (padrão): pipeline do Transformers.js no próprio PC
 *    (WebGPU quando disponível, senão WASM/CPU) — offline e sem chave;
 *  - Gemini na nuvem: chave gratuita do Google AI Studio (js/gemini.js) com
 *    o Gemini 3.5 Transcribe ou o Gemini 3.8 Flash — áudio vai direto do
 *    navegador para o Google.
 *
 * A fila processa um trecho por vez, na ordem em que chegam.
 * Eventos: 'status' | 'start' | 'result' | 'dropped' | 'idle' | 'error'
 */

import { pipeline, env } from '../vendor/transformers/transformers.web.min.js';
import {
  isGeminiModel,
  geminiModelId,
  geminiLabel,
  verifyKey,
  transcribeAudio,
  getStoredKey,
} from './gemini.js';

// Usa os arquivos do ONNX Runtime hospedados localmente (funciona offline
// depois do primeiro carregamento; os modelos continuam vindo do Hugging Face).
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL('../vendor/ort/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url).href,
  wasm: new URL('../vendor/ort/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href,
};

export const MODELS = {
  tiny: { id: 'Xenova/whisper-tiny', label: 'Tiny' },
  base: { id: 'Xenova/whisper-base', label: 'Base' },
  small: { id: 'Xenova/whisper-small', label: 'Small' },
};

/** Nome amigável do modelo ativo (para pills e status). */
export function modelLabel(modelKey) {
  if (isGeminiModel(modelKey)) return geminiLabel(modelKey);
  const model = MODELS[modelKey];
  return model ? `Whisper ${model.label}` : String(modelKey ?? '');
}

const MAX_QUEUE = 6;

async function detectAdapter() {
  if (!navigator.gpu) return null;
  try {
    return await navigator.gpu.requestAdapter();
  } catch {
    return null;
  }
}

/** Remove artefatos comuns do Whisper em trechos curtos. */
function cleanText(text) {
  let t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // Símbolos/pontuação pura ou marcações tipo "(music)"
  if (/^[\p{P}\p{S}\s]+$/u.test(t)) return '';
  if (/^\((?:music|aplauso|applause|silêncio|silence|risos|laughs?)\)$/iu.test(t)) return '';
  return t;
}

export class Transcriber extends EventTarget {
  constructor() {
    super();
    this.pipe = null;
    this.pipeKey = null;       // modelo Whisper já carregado em this.pipe
    this.pipeDevice = null;    // device usado na criação do pipe ('webgpu'|'wasm')
    this.geminiReady = false;  // chave do Gemini verificada com sucesso
    this.modelKey = null;
    this.device = null;        // 'webgpu' | 'wasm' | 'cloud'
    this.language = 'pt';
    this.loading = false;
    this.queue = [];
    this.running = false;
    this.latencies = [];
  }

  get ready() {
    if (!this.modelKey) return false;
    return isGeminiModel(this.modelKey) ? this.geminiReady : !!this.pipe;
  }

  get pending() {
    return this.queue.length + (this.running ? 1 : 0);
  }

  get deviceLabel() {
    if (this.device === 'cloud') return 'nuvem (Google)';
    if (this.device === 'webgpu') return 'WebGPU · GPU';
    if (this.device === 'wasm') return 'WASM · CPU';
    return '…';
  }

  /**
   * Carrega (ou troca) o modelo: Whisper local ou Gemini na nuvem.
   * @param {'tiny'|'base'|'small'|'gemini-transcribe'} modelKey
   */
  async load(modelKey) {
    if (this.loading) return;
    if (this.modelKey === modelKey && this.ready) return;
    if (isGeminiModel(modelKey)) return this.#loadGemini(modelKey);
    return this.#loadWhisper(modelKey);
  }

  /** Verifica a chave do Gemini (ou mostra o painel quando não há chave). */
  async #loadGemini(modelKey) {
    this.loading = true;
    try {
      this.dispatchEvent(new CustomEvent('status', { detail: { phase: 'checking' } }));
      this.modelKey = modelKey;
      this.device = 'cloud';
      this.geminiReady = false;

      const key = getStoredKey();
      if (!key) {
        this.dispatchEvent(new CustomEvent('status', { detail: { phase: 'need-key' } }));
        return;
      }

      const check = await verifyKey(key, geminiModelId(modelKey));
      if (!check.ok) {
        console.warn('[TranscriptAll] Chave do Gemini recusada:', check.message);
        this.dispatchEvent(
          new CustomEvent('status', { detail: { phase: 'error', message: check.message } }),
        );
        return;
      }

      this.geminiReady = true;
      this.dispatchEvent(
        new CustomEvent('status', { detail: { phase: 'ready', device: 'cloud' } }),
      );
    } finally {
      this.loading = false;
    }
  }

  /** Carrega o pipeline Whisper (reusa o modelo já baixado, se for o caso). */
  async #loadWhisper(modelKey) {
    if (this.pipe && this.pipeKey === modelKey) {
      this.modelKey = modelKey;
      // Reativa o device real do pipeline (this.device pode ter ficado em
      // 'cloud' depois de uma troca temporária para o Gemini).
      if (this.pipeDevice) this.device = this.pipeDevice;
      this.dispatchEvent(
        new CustomEvent('status', { detail: { phase: 'ready', device: this.device } }),
      );
      return;
    }

    this.loading = true;
    const fileStats = new Map(); // file → {loaded, total}

    const onProgress = (payload) => {
      if (!payload || typeof payload !== 'object') return;
      const { status, file } = payload;
      if (status === 'progress' || status === 'done') {
        if (file) {
          fileStats.set(file, {
            loaded: payload.total ? payload.loaded : 0,
            total: payload.total ?? 0,
          });
        }
        let loaded = 0;
        let total = 0;
        for (const s of fileStats.values()) {
          loaded += s.loaded;
          total += s.total;
        }
        const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
        this.dispatchEvent(
          new CustomEvent('status', {
            detail: {
              phase: 'downloading',
              percent,
              file: file ? file.split('/').pop() : null,
            },
          }),
        );
      }
    };

    try {
      const adapter = await detectAdapter();
      const preferWebGPU = !!adapter;
      const dtype =
        preferWebGPU && adapter.features.has('shader-f16')
          ? 'fp16'
          : preferWebGPU
            ? 'fp32'
            : 'q8';

      this.dispatchEvent(new CustomEvent('status', { detail: { phase: 'downloading', percent: 0 } }));

      let pipe;
      let device;
      try {
        device = preferWebGPU ? 'webgpu' : 'wasm';
        pipe = await pipeline('automatic-speech-recognition', MODELS[modelKey].id, {
          device,
          dtype: preferWebGPU ? dtype : 'q8',
          progress_callback: onProgress,
        });
      } catch (webgpuError) {
        if (!preferWebGPU) throw webgpuError;
        // WebGPU falhou ao criar as sessões: tenta de novo em CPU (q8)
        device = 'wasm';
        pipe = await pipeline('automatic-speech-recognition', MODELS[modelKey].id, {
          device: 'wasm',
          dtype: 'q8',
          progress_callback: onProgress,
        });
        console.warn('[TranscriptAll] WebGPU indisponível, usando WASM:', webgpuError);
      }

      // Aquecimento: compila os kernels da GPU e inicializa o tokenizador
      // para que o primeiro trecho real não trave.
      this.dispatchEvent(new CustomEvent('status', { detail: { phase: 'compiling' } }));
      const warm = new Float32Array(16000);
      for (let i = 0; i < warm.length; i++) warm[i] = (Math.random() * 2 - 1) * 1e-4;
      try {
        await pipe(warm, this.#opts({ maxNewTokens: 6 }));
      } catch (e) {
        console.warn('[TranscriptAll] Aquecimento ignorado:', e);
      }

      this.pipe = pipe;
      this.pipeKey = modelKey;
      this.modelKey = modelKey;
      this.device = device;
      this.pipeDevice = device;
      this.dispatchEvent(
        new CustomEvent('status', { detail: { phase: 'ready', device } }),
      );
    } catch (error) {
      console.error('[TranscriptAll] Falha ao carregar o modelo:', error);
      this.dispatchEvent(
        new CustomEvent('status', {
          detail: {
            phase: 'error',
            message:
              'Não foi possível baixar/carregar o modelo. Verifique sua conexão com a internet ' +
              '(a primeira execução baixa o modelo uma única vez).',
          },
        }),
      );
      throw error;
    } finally {
      this.loading = false;
    }
  }

  /**
   * Envia um trecho para transcrição.
   * @param {{id: number, t0: number, t1: number, pcm: Float32Array}} segment
   */
  submit(segment) {
    if (!this.ready) return;
    if (this.queue.length >= MAX_QUEUE) {
      const dropped = this.queue.shift();
      this.dispatchEvent(new CustomEvent('dropped', { detail: { segment: dropped } }));
    }
    this.queue.push(segment);
    this.#pump();
  }

  #opts(extra = {}) {
    const opts = { task: 'transcribe', return_timestamps: false, ...extra };
    if (this.language && this.language !== 'auto') {
      opts.language = this.language;
    } else {
      // Detecção automática: não força idioma nem tarefa
      delete opts.task;
    }
    return opts;
  }

  async #pump() {
    if (this.running) return;
    this.running = true;

    while (this.queue.length > 0) {
      const segment = this.queue.shift();
      this.dispatchEvent(new CustomEvent('start', { detail: { segment } }));

      const t0 = performance.now();
      try {
        const gemini = isGeminiModel(this.modelKey);
        const raw = gemini
          ? await this.#transcribeGemini(segment)
          : (await this.pipe(segment.pcm, this.#opts()))?.text;
        const ms = Math.round(performance.now() - t0);
        const text = cleanText(raw);
        this.latencies.push(ms);
        if (this.latencies.length > 50) this.latencies.shift();
        this.dispatchEvent(
          new CustomEvent('result', { detail: { segment, text, ms } }),
        );
      } catch (error) {
        console.error('[TranscriptAll] Erro na transcrição:', error);
        this.dispatchEvent(
          new CustomEvent('error', {
            detail: { segment, message: error?.message ?? String(error) },
          }),
        );
      }
    }

    this.running = false;
    this.dispatchEvent(new CustomEvent('idle'));
  }

  /**
   * Transcreve um trecho pela API do Gemini (com retentativa em 429 para
   * acomodar o limite de requisições do plano gratuito).
   */
  async #transcribeGemini(segment) {
    const key = getStoredKey();
    if (!key) {
      throw new Error('Chave da API do Gemini não encontrada. Informe a chave no painel do modelo.');
    }
    const delays = [5000, 10000, 20000];
    for (let attempt = 0; ; attempt++) {
      try {
        return await transcribeAudio({
          key,
          pcm: segment.pcm,
          lang: this.language,
          model: geminiModelId(this.modelKey),
        });
      } catch (error) {
        if (error?.code === 429 && attempt < delays.length) {
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
          continue;
        }
        throw error;
      }
    }
  }

  get averageLatency() {
    if (this.latencies.length === 0) return null;
    return Math.round(this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length);
  }
}
