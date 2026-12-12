/**
 * TranscriptAll — Gemini 3.5 Transcribe (Google AI Studio).
 *
 * Cliente REST da API Gemini para transcrição na nuvem. Requer uma chave de
 * API criada em https://aistudio.google.com/apikeys — a chave é gratuita e o
 * modelo Gemini 3.5 Transcribe é "free of charge" no plano free da API.
 *
 * A chave fica apenas no localStorage deste navegador. O áudio de cada trecho
 * vai direto do navegador para o Google (não passa pelo servidor local).
 */

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** Modelo dedicado de transcrição (STT) da Google. */
export const GEMINI_MODEL = 'gemini-3.5-transcribe';
export const GEMINI_LABEL = 'Gemini 3.5 Transcribe';

/** Valor da <option> que ativa o backend Gemini no seletor de modelo. */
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

/** true se o código do seletor corresponde ao backend Gemini. */
export function isGeminiModel(modelKey) {
  return (
    modelKey === GEMINI_SELECT_VALUE ||
    (typeof modelKey === 'string' && modelKey.startsWith('gemini-'))
  );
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
      return makeError(`Modelo "${GEMINI_MODEL}" indisponível para esta chave.`, 404);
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
 * @returns {Promise<{ok: boolean, message?: string}>}
 */
export async function verifyKey(key) {
  try {
    await request(`/models/${GEMINI_MODEL}`, { key });
    return { ok: true };
  } catch (error) {
    if (error.code === 429) return { ok: true }; // chave válida, só passou do limite
    return { ok: false, message: error.message };
  }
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
 * @param {{key: string, pcm: Float32Array, lang?: string, sampleRate?: number}} params
 * @returns {Promise<string>} texto transcrito ('' se nada foi falado)
 */
export async function transcribeAudio({ key, pcm, lang, sampleRate = 16000 }) {
  const wav = encodeWav(pcm, sampleRate);
  const body = {
    model: `models/${GEMINI_MODEL}`,
    input: [{ type: 'audio', data: toBase64(wav), mime_type: 'audio/wav' }],
    generation_config: {
      transcription_config: { language_codes: languageCodes(lang) },
    },
  };

  const data = await request('/interactions', { method: 'POST', key, body });
  const text = extractText(data);
  if (!text && data?.status && data.status !== 'completed') {
    throw makeError(`A transcrição não foi concluída (status: ${data.status}).`, 'incomplete');
  }
  return text;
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
