/**
 * TranscriptAll — Gemini (Google AI Studio) para transcrição na nuvem.
 *
 * Cliente REST da API Gemini com três rotas, escolhidas pelo modelo:
 *  - Gemini 3.5 Transcribe: modelo dedicado de STT (via Interactions API);
 *  - Gemini 3.8 Flash: modelo geral multimodal (via generateContent com o
 *    áudio embutido), usado também para transcrever;
 *  - Gemini Transcribe Live 1 / 3.5 Transcribe Live: streaming pela Live API
 *    (WebSocket) — ver js/gemini-live.js.
 *
 * Requer uma chave criada em https://aistudio.google.com/apikeys — a chave é
 * gratuita e todos esses modelos são "free of charge" no plano free da API.
 *
 * A chave fica apenas no localStorage deste navegador. O áudio de cada trecho
 * vai direto do navegador para o Google (não passa pelo servidor local).
 */

import { transcribeLive } from './gemini-live.js';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** Modelo dedicado de transcrição (STT) da Google. */
export const GEMINI_MODEL = 'gemini-3.5-transcribe';
export const GEMINI_LABEL = 'Gemini 3.5 Transcribe';

/** Modelo geral Gemini (multimodal) usado também para transcrever. */
export const GEMINI_FLASH_MODEL = 'gemini-3.8-flash';
export const GEMINI_FLASH_LABEL = 'Gemini 3.8 Flash';

/** Modelos de transcrição em streaming (Live API / WebSocket). */
export const GEMINI_LIVE_MODEL = 'gemini-transcribe-live-1';
export const GEMINI_LIVE_LABEL = 'Gemini Transcribe Live 1';
export const GEMINI_35_LIVE_MODEL = 'gemini-3.5-transcribe-live';
export const GEMINI_35_LIVE_LABEL = 'Gemini 3.5 Transcribe Live';

/** Valor da <option> que ativa o backend Gemini dedicado no seletor. */
export const GEMINI_SELECT_VALUE = 'gemini-transcribe';

/** Onde a chave é guardada no localStorage. */
export const GEMINI_KEY_STORAGE = 'transcriptall.gemini-key';

/** Idioma do app → código BCP-47 aceito pelo transcription_config. */
const LANG_BCP47 = {
  pt: 'pt-BR',
  en: 'en-US',
  es: 'es-419',
  fr: 'fr-FR',
};

/** Nome do idioma para o prompt do modelo geral. */
const LANG_NAMES = {
  pt: 'português do Brasil',
  en: 'inglês',
  es: 'espanhol',
  fr: 'francês',
};

/** true se o código do seletor corresponde ao backend Gemini. */
export function isGeminiModel(modelKey) {
  return (
    modelKey === GEMINI_SELECT_VALUE ||
    (typeof modelKey === 'string' && modelKey.startsWith('gemini-'))
  );
}

/** Id REST do modelo Gemini para a chave do seletor ('gemini-transcribe' → 3.5). */
export function geminiModelId(modelKey) {
  if (modelKey === GEMINI_SELECT_VALUE) return GEMINI_MODEL;
  if (typeof modelKey === 'string' && modelKey.startsWith('gemini-')) return modelKey;
  return GEMINI_MODEL;
}

/** Rótulo amigável do modelo Gemini (pill, status, exportação). */
export function geminiLabel(modelKey) {
  const id = geminiModelId(modelKey);
  if (id === GEMINI_MODEL) return GEMINI_LABEL;
  if (id === GEMINI_FLASH_MODEL) return GEMINI_FLASH_LABEL;
  if (id === GEMINI_LIVE_MODEL) return GEMINI_LIVE_LABEL;
  if (id === GEMINI_35_LIVE_MODEL) return GEMINI_35_LIVE_LABEL;
  return id;
}

/** true quando o modelo transcreve pela Live API (WebSocket). */
export function isLiveModel(modelId) {
  return (
    modelId === GEMINI_LIVE_MODEL ||
    (typeof modelId === 'string' && modelId.endsWith('-transcribe-live'))
  );
}

/** true quando o modelo tem endpoint dedicado de transcrição (Interactions API). */
function isDedicatedTranscribe(modelId) {
  return !isLiveModel(modelId) && (modelId === GEMINI_MODEL || modelId.endsWith('-transcribe'));
}

/** Lista de language_codes (vazio = detecção automática). */
export function languageCodes(lang) {
  if (!lang || lang === 'auto') return [];
  return [LANG_BCP47[lang] ?? lang];
}

/** Float32 mono [-1, 1] → buffer WAV 16-bit PCM. */
export function encodeWav(samples, sampleRate = 16000) {
  const n = samples.length;
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // tamanho do subchunk fmt
  view.setUint16(20, 1, true); // formato PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits por amostra
  writeStr(36, 'data');
  view.setUint32(40, n * 2, true);

  let offset = 44;
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

/** ArrayBuffer → base64 (em blocos, para não estourar a pilha). */
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Traduz o status HTTP da API em uma mensagem amigável (PT-BR). */
function friendlyError(status, detail) {
  const d = (detail || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  switch (status) {
    case 400:
      if (/API_KEY_INVALID|API key not valid/i.test(detail)) {
        return makeError(
          'Chave de API inválida. Gere uma nova em aistudio.google.com/apikeys.',
          400,
        );
      }
      return makeError(`A API do Gemini recusou a requisição.${d ? ` (${d})` : ''}`, 400);
    case 401:
    case 403:
      return makeError(
        'Chave de API inválida ou sem permissão. Confira a chave em aistudio.google.com/apikeys ' +
          '(se ela tem restrição de domínio, inclua localhost:8787 ou remova a restrição).',
        status,
      );
    case 404:
      return makeError(`Modelo indisponível para esta chave.${d ? ` (${d})` : ''}`, 404);
    case 429:
      return makeError(
        'Limite de requisições do Gemini atingido (plano gratuito). ' +
          'Aguarde alguns segundos e tente de novo.',
        429,
      );
    case 500:
    case 502:
    case 503:
    case 504:
      return makeError('O serviço do Gemini está instável no momento. Tente de novo em instantes.', status);
    default:
      return makeError(`Erro ${status} na API do Gemini.${d ? ` (${d})` : ''}`, status);
  }
}

async function request(path, { method = 'GET', key, body } = {}) {
  // Apenas headers "simples" para o navegador: x-goog-api-key + Content-Type
  // passam no preflight CORS do Google. Um header extra (ex.: Api-Revision)
  // faz o Chrome abortar a chamada com TypeError antes de ela sair.
  let res;
  try {
    res = await fetch(BASE_URL + path, {
      method,
      headers: {
        'x-goog-api-key': key,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw makeError(
      'Sem conexão com a internet (ou o navegador bloqueou a chamada à API do Google).',
      'network',
    );
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* resposta sem JSON */
  }

  if (!res.ok) throw friendlyError(res.status, data?.error?.message ?? '');
  return data;
}

/**
 * Confere se a chave acessa o modelo de transcrição.
 * @param {string} key
 * @param {string} [model] id REST do modelo (padrão: Gemini 3.5 Transcribe)
 * @returns {Promise<{ok: boolean, message?: string}>}
 */
export async function verifyKey(key, model = GEMINI_MODEL) {
  // Troca comum de painéis: chave de outro provedor colada aqui.
  if (/^sk-or-/i.test(key || '')) {
    return {
      ok: false,
      message:
        'Essa é uma chave do OpenRouter. Cole a chave do Google AI Studio ' +
        '(começa com AIza…) — a mesma usada na aba de IAs com provedor Gemini.',
    };
  }
  try {
    await request(`/models/${model}`, { key });
    return { ok: true };
  } catch (error) {
    if (error.code === 429) return { ok: true }; // chave válida, só passou do limite
    // Modelos da Live API podem não aparecer em /models: valida a chave no
    // modelo base para não recusar uma chave boa.
    if (error.code === 404 && model !== GEMINI_MODEL && isLiveModel(model)) {
      try {
        await request(`/models/${GEMINI_MODEL}`, { key });
        return { ok: true };
      } catch (fallback) {
        if (fallback.code === 429) return { ok: true };
        return { ok: false, message: fallback.message };
      }
    }
    return { ok: false, message: error.message };
  }
}

/** Prompt de transcrição para o modelo geral (generateContent). */
function transcriptionPrompt(lang) {
  const idioma =
    lang && lang !== 'auto'
      ? ` em ${LANG_NAMES[lang] ?? lang}`
      : ', detectando o idioma automaticamente';
  return (
    `Transcreva fielmente este áudio${idioma}. ` +
    'Responda apenas com o texto da transcrição, sem comentários nem marcações.'
  );
}

/** Extrai o texto da resposta (vários formatos possíveis da API). */
export function extractText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text;
  }
  const fromSteps = [];
  for (const step of data?.steps ?? []) {
    for (const content of step?.content ?? []) {
      if (typeof content?.text === 'string') fromSteps.push(content.text);
    }
  }
  if (fromSteps.length) return fromSteps.join(' ');

  const fromOutputs = [];
  for (const out of data?.outputs ?? []) {
    if (typeof out?.text === 'string') fromOutputs.push(out.text);
  }
  if (fromOutputs.length) return fromOutputs.join(' ');

  return '';
}

/**
 * Transcreve um trecho de áudio (Float32 mono @ 16 kHz) via Gemini.
 * @param {{key: string, pcm: Float32Array, lang?: string, sampleRate?: number, model?: string}} params
 * @returns {Promise<string>} texto transcrito ('' se nada foi falado)
 */
export async function transcribeAudio({ key, pcm, lang, sampleRate = 16000, model }) {
  const modelId = model ?? GEMINI_MODEL;

  // Live API (WebSocket): streaming — não passa pelo REST daqui embaixo.
  if (isLiveModel(modelId)) {
    return transcribeLive({
      key,
      pcm,
      langCodes: languageCodes(lang),
      model: `models/${modelId}`,
      sampleRate,
    });
  }

  const wav = encodeWav(pcm, sampleRate);
  const data = isDedicatedTranscribe(modelId)
    ? await requestInteractions({ key, wav, lang, modelId })
    : await requestGenerateContent({ key, wav, lang, modelId });
  const text = isDedicatedTranscribe(modelId) ? extractText(data) : extractCandidateText(data);
  if (!text && data?.status && data.status !== 'completed') {
    throw makeError(`A transcrição não foi concluída (status: ${data.status}).`, 'incomplete');
  }
  return text;
}

/** Modelo dedicado (Interactions API com transcription_config). */
async function requestInteractions({ key, wav, lang, modelId }) {
  const body = {
    model: `models/${modelId}`,
    input: [{ type: 'audio', data: toBase64(wav), mime_type: 'audio/wav' }],
    generation_config: {
      transcription_config: { language_codes: languageCodes(lang) },
    },
  };
  return request('/interactions', { method: 'POST', key, body });
}

/** Modelo geral (generateContent com o áudio embutido + prompt de transcrição). */
async function requestGenerateContent({ key, wav, lang, modelId }) {
  const body = {
    contents: [
      {
        parts: [
          { inline_data: { mime_type: 'audio/wav', data: toBase64(wav) } },
          { text: transcriptionPrompt(lang) },
        ],
      },
    ],
    generation_config: { temperature: 0, max_output_tokens: 8192 },
  };
  return request(`/models/${modelId}:generateContent`, { method: 'POST', key, body });
}

/** Texto da resposta de generateContent. */
function extractCandidateText(data) {
  return (data?.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
}

/** lê a chave salva no localStorage ('' se não houver). */
export function getStoredKey() {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

/** grava (ou apaga, com valor vazio) a chave no localStorage. */
export function storeKey(value) {
  try {
    if (value) localStorage.setItem(GEMINI_KEY_STORAGE, value);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
    return true;
  } catch {
    return false;
  }
}
