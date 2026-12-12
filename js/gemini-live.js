/**
 * TranscriptAll — Gemini Transcription via Live API (WebSocket).
 *
 * Os modelos de transcrição em streaming da Google (gemini-transcribe-live-1
 * e gemini-3.5-transcribe-live) só funcionam pela Live API: uma conexão
 * WebSocket bidirecional por onde vai o PCM e de onde voltam os transcripts
 * parciais (interim) e finais. Não há REST nem preflight CORS aqui — o
 * navegador abre o WebSocket direto para o Google com a chave na query string.
 *
 * Modelo de uso no app: um segmento de áudio = uma sessão. A sessão abre,
 * envia o PCM em blocos de 100 ms, marca o fim do stream (audioStreamEnd)
 * e espera o transcript final. Limite da API: 10 minutos por sessão — nenhum
 * segmento chega perto disso.
 *
 * Este módulo NÃO importa js/gemini.js (evita ciclo): ele recebe os
 * language_codes já prontos.
 */

const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

/** Float32 mono [-1, 1] → Int16 PCM little-endian. */
function toPcm16(pcm) {
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** Int16Array → base64 (em blocos, para não estourar a pilha). */
function pcm16ToBase64(samples) {
  const u8 = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < u8.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function liveError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Traduz o erro da Live API em mensagem amigável (PT-BR). */
function friendlyLive(status, detail) {
  const d = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (/API_KEY_INVALID|api key not valid/i.test(d)) {
    return 'Chave de API inválida. Gere uma nova em aistudio.google.com/apikeys.';
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(d)) {
    return (
      'Limite de requisições do Gemini atingido (plano gratuito). ' +
      'Aguarde alguns segundos e tente de novo.'
    );
  }
  if (status === 404) {
    return `Modelo indisponível para esta chave${d ? ` (${d})` : ''}.`;
  }
  return `A API do Gemini recusou a transcrição${d ? ` (${d})` : ''}.`;
}

/** Lê um campo aceitando tanto camelCase quanto snake_case. */
function pick(obj, camel, snake) {
  if (!obj) return undefined;
  return obj[camel] !== undefined ? obj[camel] : obj[snake];
}

/**
 * Transcreve um segmento de áudio (Float32 mono @ 16 kHz) pela Live API.
 * @param {{key: string, pcm: Float32Array, langCodes?: string[], model: string,
 *          sampleRate?: number, timeoutMs?: number}} params
 * @returns {Promise<string>} transcript final ('' se nada foi falado)
 */
export function transcribeLive({
  key,
  pcm,
  langCodes = [],
  model,
  sampleRate = 16000,
  timeoutMs = 30000,
}) {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(`${WS_URL}?key=${encodeURIComponent(key)}`);
    } catch {
      reject(liveError('Não foi possível abrir a conexão com a API do Gemini.', 'network'));
      return;
    }

    const samples = toPcm16(pcm);
    let setupReady = false;
    let streamEnded = false;
    let finalText = '';
    let interimText = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* já fechado */
      }
    };

    const done = (text) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(text);
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      // Sem transcript final: aproveita o parcial, se houver algum.
      if (finalText || interimText) {
        done(finalText || interimText);
        return;
      }
      fail(
        liveError(
          'A transcrição não chegou a tempo (tempo esgotado aguardando a API do Gemini).',
          'timeout',
        ),
      );
    }, timeoutMs);

    const sendAudio = () => {
      if (streamEnded || ws.readyState !== WebSocket.OPEN) return;
      streamEnded = true;
      const CHUNK = Math.round(sampleRate / 10); // 100 ms por bloco
      for (let i = 0; i < samples.length; i += CHUNK) {
        ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                data: pcm16ToBase64(samples.subarray(i, i + CHUNK)),
                mimeType: `audio/pcm;rate=${sampleRate}`,
              },
            },
          }),
        );
      }
      ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    };

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          setup: {
            model,
            generationConfig: { responseModalities: ['TEXT'] },
            inputAudioTranscription: { languageCodes: langCodes },
          },
        }),
      );
      // Redeparação: se o setupComplete não chegar em 5 s, envia mesmo assim.
      setTimeout(() => {
        if (!setupReady && ws.readyState === WebSocket.OPEN) {
          setupReady = true;
          sendAudio();
        }
      }, 5000);
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (pick(msg, 'setupComplete', 'setup_complete') !== undefined) {
        if (!setupReady) {
          setupReady = true;
          sendAudio();
        }
        return;
      }

      const err = pick(msg, 'error', 'error');
      if (err) {
        fail(liveError(friendlyLive(err.code, err.message), err.code || 'api'));
        return;
      }

      const sc = pick(msg, 'serverContent', 'server_content');
      if (!sc) return;

      const final = pick(sc, 'inputTranscription', 'input_transcription')?.text;
      if (typeof final === 'string' && final) finalText = final;

      const interim = pick(sc, 'interimInputTranscription', 'interim_input_transcription')?.text;
      if (typeof interim === 'string' && interim) interimText = interim;

      if (streamEnded && finalText) {
        done(finalText);
        return;
      }
      const turnDone =
        pick(sc, 'turnComplete', 'turn_complete') || pick(sc, 'generationComplete', 'generation_complete');
      if (streamEnded && turnDone) done(finalText || interimText);
    };

    ws.onerror = () => {
      // O motivo real vem no onclose (event.reason) — não encerra aqui.
    };

    ws.onclose = (event) => {
      if (settled) return;
      if (finalText || interimText) {
        done(finalText || interimText);
        return;
      }
      const reason = String(event.reason || '').replace(/\s+/g, ' ').trim();
      const auth =
        event.code === 1008 ||
        event.code === 4401 ||
        event.code === 4403 ||
        /api key|api_key|permission|unauthenticated/i.test(reason);
      fail(
        liveError(
          auth
            ? 'Chave do Gemini recusada pela Live API. Confira a chave em aistudio.google.com/apikeys.'
            : `A conexão com a Live API do Gemini foi encerrada antes do fim da transcrição${
                reason ? ` (${reason.slice(0, 160)})` : ''
              }.`,
          event.code || 'closed',
        ),
      );
    };
  });
}
