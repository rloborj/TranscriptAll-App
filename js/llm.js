/**
 * TranscriptAll — Cliente de IA de texto (resumos/análises/documentos).
 *
 * Envia a transcrição para o modelo escolhido no catálogo (js/aicatalog.js)
 * e devolve o texto gerado. Dois formatos de API:
 *  - OpenAI-compatible (OpenRouter): POST /chat/completions com Bearer;
 *  - Gemini (Google AI Studio): POST /models/{id}:generateContent com
 *    x-goog-api-key — reaproveita a chave da transcrição.
 *
 * As chaves ficam apenas no localStorage deste navegador. Todas as
 * respostas de erro viram mensagens amigáveis em PT-BR.
 */

import { PROVIDERS } from './aicatalog.js';
import { getStoredKey as getGeminiKey, storeKey as storeGeminiKey } from './gemini.js';

const GENERATION_PROMPT_LIMIT = 4000; // tokens de saída (OpenAI-compatível)

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ Chaves

/** Lê a chave salva de um provedor ('' se não houver). */
export function getAiKey(providerId) {
  const provider = PROVIDERS[providerId];
  if (!provider) return '';
  if (providerId === 'gemini') return getGeminiKey();
  try {
    return localStorage.getItem(provider.storageKey) || '';
  } catch {
    return '';
  }
}

/** Grava (ou apaga, com valor vazio) a chave de um provedor. */
export function setAiKey(providerId, value) {
  const provider = PROVIDERS[providerId];
  if (!provider) return false;
  if (providerId === 'gemini') return storeGeminiKey(value);
  try {
    if (value) localStorage.setItem(provider.storageKey, value);
    else localStorage.removeItem(provider.storageKey);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------- Verificação

/**
 * Confere se a chave é aceita pelo provedor.
 * @returns {Promise<{ok: boolean, message?: string}>}
 */
export async function verifyProvider(providerId, key) {
  const provider = PROVIDERS[providerId];
  if (!provider) return { ok: false, message: 'Provedor desconhecido.' };

  try {
    if (providerId === 'gemini') {
      const res = await fetch(`${provider.baseURL}/models?pageSize=1`, {
        headers: { 'x-goog-api-key': key },
      });
      if (res.ok) return { ok: true };
      const data = await readJson(res);
      const detail = data?.error?.message || '';
      if (res.status === 400 && /API_KEY_INVALID|not valid/i.test(detail)) {
        return {
          ok: false,
          message: 'Chave de API inválida. Gere uma nova em aistudio.google.com/apikeys.',
        };
      }
      if (res.status === 429) return { ok: true }; // chave válida, só passou do limite
      return {
        ok: false,
        message: detail ? `Chave recusada: ${detail.slice(0, 160)}` : `Chave recusada (HTTP ${res.status}).`,
      };
    }

    // OpenRouter: GET /auth/key valida o Bearer sem gastar tokens.
    const res = await fetch(`${provider.baseURL}/auth/key`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: 'Chave recusada pelo OpenRouter. Confira e salve de novo (openrouter.ai/keys).' };
    }
    return { ok: false, message: `OpenRouter respondeu HTTP ${res.status} ao verificar a chave.` };
  } catch {
    return {
      ok: false,
      message: 'Sem conexão com a internet (ou o navegador bloqueou a chamada ao provedor).',
    };
  }
}

// --------------------------------------------------------------- Geração

/** Traduz o status HTTP em mensagem amigável (PT-BR). */
function friendlyError(status, detail, providerLabel, model) {
  const d = String(detail || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  switch (status) {
    case 400:
      if (/API_KEY_INVALID|API key not valid|invalid_api_key/i.test(detail)) {
        return makeError(
          'Chave de API inválida. Gere uma nova em aistudio.google.com/apikeys.',
          400,
        );
      }
      return makeError(`${providerLabel} recusou a requisição.${d ? ` (${d})` : ''}`, 400);
    case 401:
    case 403:
      return makeError(
        'Chave de API inválida ou sem permissão. Confira a chave salva para este provedor.',
        status,
      );
    case 402:
      return makeError(
        'Créditos insuficientes no OpenRouter — os modelos grátis não têm custo; confira em openrouter.ai/credits.',
        402,
      );
    case 404:
      return makeError(
        `Modelo "${model}" indisponível para esta chave (ou não existe mais neste provedor).`,
        404,
      );
    case 429:
      return makeError(
        'Limite de uso atingido neste modelo (free tier). Aguarde alguns minutos e tente de novo.',
        429,
      );
    case 500:
    case 502:
    case 503:
    case 504:
      return makeError('O serviço da IA está instável no momento. Tente de novo em instantes.', status);
    default:
      return makeError(`Erro ${status} na API.${d ? ` (${d})` : ''}`, status);
  }
}

/** Família OpenAI-compatible (OpenRouter). */
async function openaiGenerate({ provider, key, model, system, prompt, signal }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });

  let res;
  try {
    res = await fetch(`${provider.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        max_tokens: GENERATION_PROMPT_LIMIT,
      }),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw makeError(
      'Sem conexão com a internet (ou o navegador bloqueou a chamada ao provedor).',
      'network',
    );
  }

  const data = await readJson(res);
  if (!res.ok) {
    throw friendlyError(res.status, data?.error?.message ?? '', provider.label, model);
  }

  let content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw makeError('A IA retornou uma resposta vazia. Tente de novo.', 'empty');
  }
  return content.trim();
}

/** Família Gemini (Google AI Studio). */
async function geminiGenerate({ provider, key, model, system, prompt, signal }) {
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 8192 },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  let res;
  try {
    res = await fetch(`${provider.baseURL}/models/${model}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw makeError(
      'Sem conexão com a internet (ou o navegador bloqueou a chamada à API do Google).',
      'network',
    );
  }

  const data = await readJson(res);
  if (!res.ok) {
    throw friendlyError(res.status, data?.error?.message ?? '', provider.label, model);
  }

  const candidate = data?.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  if (!text) {
    const reason = candidate?.finishReason || data?.promptFeedback?.blockReason;
    throw makeError(
      reason
        ? `A IA não gerou texto (motivo: ${reason}). Reformule o pedido e tente de novo.`
        : 'A IA retornou uma resposta vazia. Tente de novo.',
      'empty',
    );
  }
  return text;
}

/**
 * Gera texto a partir de um pedido + transcrição.
 * @param {{providerId: string, model: string, system?: string, prompt: string, signal?: AbortSignal}} params
 * @returns {Promise<string>}
 */
export async function generateText({ providerId, model, system, prompt, signal }) {
  const provider = PROVIDERS[providerId];
  if (!provider) throw makeError('Provedor de IA desconhecido.', 'provider');
  const key = getAiKey(providerId);
  if (!key) throw makeError('Informe a chave da API deste provedor antes de gerar.', 'no-key');

  const args = { provider, key, model, system, prompt, signal };
  return providerId === 'gemini' ? geminiGenerate(args) : openaiGenerate(args);
}
