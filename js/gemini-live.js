/**
 * TranscriptAll — Gemini Transcription via Live API (WebSocket).
 *
 * Os modelos de transcrição em streaming da Google (gemini-transcribe-live-1
 * e gemini-3.5-transcribe-live) só funcionam pela Live API: uma conexão
 * WebSocket bidirecional por onde vai o PCM e de onde voltam os transcripts
 * parciais (interim) e finais. Não há REST nem preflight CORS aqui — o
 * navegador abre o WebSocket direto para o Google com a chave na query string.
 *
 * Protocolo (BidiGenerateContent, JSON camelCase):
 *   → { setup: { model, generationConfig, inputAudioTranscription } }
 *   ← { setupComplete }
 *   → { realtimeInput: { audio: { data, mimeType } } }   (blocos de 100 ms)
 *   → { realtimeInput: { audioStreamEnd: true } }
 *   ← { serverContent: { interimInputTranscription | inputTranscription | turnComplete } }
 *
 * Modelo de uso no app: um segmento de áudio = uma sessão. A sessão abre,
 * envia o PCM, marca o fim do stream e espera o transcript final. Limite da
 * API: 10 minutos por sessão — nenhum segmento chega perto disso.
 *
 * Diagnóstico: cada mensagem enviada/recebida é logada no console com o
 * prefixo '[TranscriptAll][live]' e, em caso de timeout, o resumo vai junto
 * do erro mostrado na tela (mensagens recebidas, última mensagem, áudio).
 *
 * Este módulo NÃO importa js/gemini.js (evita ciclo): ele recebe os
 * language_codes já prontos.
 */

const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const LOG = '[TranscriptAll][live]';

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

/** Nível médio (RMS) do PCM — ajuda a detectar segmento mudo/congelado. */
function rmsOf(pcm) {
  if (!pcm || !pcm.length) return 0;
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i];
    if (Number.isFinite(v)) sum += v * v;
    else return NaN; // NaN no áudio = fonte destravada
  }
  return Math.sqrt(sum / pcm.length);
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
  timeoutMs,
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
    const durationS = samples.length / sampleRate;
    const rms = rmsOf(pcm);
    // Streaming chega durante o envio; o final vem logo após o audioStreamEnd.
    // Prazo generoso cobre processamento mais lento que o tempo real em
    // segmentos longos (20 s + 2× a duração do áudio, teto de 120 s).
    const budget = timeoutMs ?? Math.min(120000, 20000 + durationS * 2000);

    const diag = {
      setupSent: false,
      setupComplete: false,
      chunks: 0,
      streamEnd: false,
      received: 0,
      last: '',
      goAway: '',
    };

    let setupReady = false;
    let streamEnded = false;
    let finalText = '';
    let interimText = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(graceTimer);
      try {
        ws.close(1000, 'done');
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

    // Pós-`audioStreamEnd`: quando chega um segmento final e não vem mais
    // nada em 1,5 s, encerra com o texto acumulado (o `turnComplete` pode
    // não chegar em todos os modelos).
    let graceTimer = null;
    const restartGrace = () => {
      clearTimeout(graceTimer);
      graceTimer = setTimeout(() => {
        if (!settled && finalText) done(finalText);
      }, 1500);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      // Sem transcript final: aproveita o parcial, se houver algum.
      if (finalText || interimText) {
        done(finalText || interimText);
        return;
      }
      const rmsLabel = Number.isNaN(rms) ? 'NaN' : rms.toFixed(3);
      const detail =
        `setup=${diag.setupSent ? 'ok' : 'não enviado'}` +
        `, setupComplete=${diag.setupComplete ? 'sim' : 'não'}` +
        `, chunks=${diag.chunks}` +
        `, streamEnd=${diag.streamEnd ? 'ok' : 'não'}` +
        `, mensagens=${diag.received}` +
        `, rms=${rmsLabel}` +
        `, duração=${durationS.toFixed(1)}s` +
        (diag.goAway ? `, goAway=${diag.goAway.slice(0, 60)}` : '') +
        (diag.last ? `, última=${diag.last.slice(0, 120)}` : '');
      console.warn(`${LOG} timeout após ${Math.round(budget / 1000)}s — ${detail}`);
      fail(
        liveError(
          `A transcrição não chegou a tempo (tempo esgotado aguardando a API do Gemini). ` +
            `[${detail}]`,
          'timeout',
        ),
      );
    }, budget);

    /**
     * Envia o PCM em blocos de 100 ms, com espaçamento (≈5× o tempo real) e
     * respeitando o buffer do socket — igual a um cliente de streaming, que
     * não despeja minutos de áudio de uma vez só.
     */
    const sendAudio = async () => {
      if (streamEnded || ws.readyState !== WebSocket.OPEN) return;
      streamEnded = true;
      diag.streamEnd = true;
      const CHUNK = Math.round(sampleRate / 10); // 100 ms por bloco
      const BATCH = 5; // 500 ms de áudio por leva
      const DELAY_MS = 100; // 100 ms de espera → ~5× mais rápido que o tempo real
      for (let i = 0; i < samples.length; i += CHUNK * BATCH) {
        if (settled || ws.readyState !== WebSocket.OPEN) return;
        while (!settled && ws.bufferedAmount > 2 * 1024 * 1024) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const end = Math.min(i + CHUNK * BATCH, samples.length);
        for (let j = i; j < end; j += CHUNK) {
          ws.send(
            JSON.stringify({
              realtimeInput: {
                audio: {
                  data: pcm16ToBase64(samples.subarray(j, j + CHUNK)),
                  mimeType: `audio/pcm;rate=${sampleRate}`,
                },
              },
            }),
          );
          diag.chunks++;
        }
        await new Promise((r) => setTimeout(r, DELAY_MS));
      }
      if (settled || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      console.debug(
        `${LOG} → fim do stream (${diag.chunks} blocos, ${durationS.toFixed(1)}s de áudio)`,
      );
    };

    ws.onopen = () => {
      const setup = {
        setup: {
          model,
          generationConfig: { responseModalities: ['TEXT'] },
          inputAudioTranscription: { languageCodes: langCodes },
        },
      };
      ws.send(JSON.stringify(setup));
      diag.setupSent = true;
      console.debug(`${LOG} → setup`, model, langCodes);
      // Redeparação: se o setupComplete não chegar em 5 s, envia mesmo assim.
      setTimeout(() => {
        if (!setupReady && ws.readyState === WebSocket.OPEN) {
          console.warn(`${LOG} setupComplete não chegou em 5s — enviando áudio mesmo assim`);
          setupReady = true;
          sendAudio();
        }
      }, 5000);
    };

    const handleMessage = (raw) => {
      diag.received++;
      diag.last = String(raw).slice(0, 300);
      console.debug(`${LOG} ←`, diag.last);

      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (pick(msg, 'setupComplete', 'setup_complete') !== undefined) {
        diag.setupComplete = true;
        if (!setupReady) {
          setupReady = true;
          sendAudio();
        }
        return;
      }

      if (pick(msg, 'goAway', 'go_away')) {
        diag.goAway = String(JSON.stringify(pick(msg, 'goAway', 'go_away')));
        return;
      }

      // Erro pode vir aninhado ({error:{...}}) ou no formato google.rpc
      // de topo ({code, message, status}).
      const err =
        pick(msg, 'error', 'error') ||
        (msg.message && msg.code !== undefined && !msg.serverContent ? msg : null);
      if (err) {
        console.warn(`${LOG} erro da API:`, err);
        fail(liveError(friendlyLive(err.code, err.message), err.code || 'api'));
        return;
      }

      const sc = pick(msg, 'serverContent', 'server_content');
      if (!sc) return;

      // VERBATIM (padrão): cada inputTranscription é um segmento novo → acumula.
      // SMART: o texto vem cumulativo (substitui tudo) → detecta pelo prefixo.
      const chunk = pick(sc, 'inputTranscription', 'input_transcription')?.text;
      if (typeof chunk === 'string' && chunk.trim()) {
        if (finalText && chunk.startsWith(finalText)) finalText = chunk;
        else finalText = finalText ? `${finalText} ${chunk.trim()}` : chunk.trim();
        if (streamEnded) restartGrace();
      }

      const interim = pick(sc, 'interimInputTranscription', 'interim_input_transcription')?.text;
      if (typeof interim === 'string' && interim) interimText = interim;

      const turnDone =
        pick(sc, 'turnComplete', 'turn_complete') ||
        pick(sc, 'generationComplete', 'generation_complete');
      if (streamEnded && turnDone) {
        done(finalText || interimText);
        return;
      }
      // Sem turnComplete, o último segmento final encerra a sessão depois de
      // uma breve pausa (respeita eventuais segmentos finais seguintes).
      if (streamEnded && finalText) restartGrace();
    };

    ws.onmessage = (event) => {
      // O servidor envia texto; se vier Blob, converte antes de parsear.
      if (typeof event.data === 'string') {
        handleMessage(event.data);
      } else if (event.data && typeof event.data.text === 'function') {
        event.data.text().then(handleMessage).catch(() => {});
      }
    };

    ws.onerror = () => {
      // O motivo real vem no onclose (event.reason) — não encerra aqui.
    };

    ws.onclose = (event) => {
      if (settled) return;
      console.debug(`${LOG} close code=${event.code} reason="${event.reason}"`);
      if (finalText || interimText) {
        done(finalText || interimText);
        return;
      }
      // Fechamento normal do servidor: se não veio texto, era áudio mudo.
      if (event.code === 1000 || event.code === 1001) {
        done(finalText || interimText || '');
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
