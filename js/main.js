/**
 * TranscriptAll — main.js
 * Liga interface, captura, segmentador (VAD), transcritor (Whisper) e exportação.
 */

import { AudioCapture } from './capture.js';
import { Segmenter } from './vad.js';
import { Transcriber, modelLabel } from './transcriber.js';
import { Transcript, formatClock } from './transcript.js';
import { loadDemoAudio, startDemoFeed } from './demo.js';
import { loadAudioFile, startFileFeed } from './audiofile.js';
import { detectFormats, VideoRecorder } from './recorder.js';
import {
  AI_GROUPS,
  AI_MODELS,
  DEFAULT_AI_MODEL,
  PROVIDERS,
  findAiModel,
} from './aicatalog.js';
import { generateText, getAiKey, setAiKey, verifyProvider } from './llm.js';
import {
  isGeminiModel,
  geminiModelId,
  getStoredKey,
  storeKey,
} from './gemini.js';

const $ = (id) => document.getElementById(id);

const els = {
  pillDevice: $('pill-device'),
  pillModel: $('pill-model'),
  fileBanner: $('file-banner'),
  sourceCards: Array.from(document.querySelectorAll('.source-card')),
  sourceHint: $('source-hint'),
  modelSelect: $('model-select'),
  modelFieldLabel: $('model-field-label'),
  geminiPanel: $('gemini-panel'),
  geminiKey: $('gemini-key'),
  btnSaveKey: $('btn-save-key'),
  geminiKeyStatus: $('gemini-key-status'),
  langSelect: $('lang-select'),
  modelBar: $('model-bar'),
  modelStatusText: $('model-status-text'),
  btnRetryModel: $('btn-retry-model'),
  btnStart: $('btn-start'),
  btnStartIco: $('btn-start-ico'),
  btnStartLabel: $('btn-start-label'),
  btnPause: $('btn-pause'),
  btnDemo: $('btn-demo'),
  btnFile: $('btn-file'),
  fileInput: $('file-audio'),
  fileProgress: $('file-progress'),
  fileBar: $('file-bar'),
  fileProgressText: $('file-progress-text'),
  recordToggle: $('record-toggle'),
  recordFormat: $('record-format'),
  recordHint: $('record-hint'),
  pillRec: $('pill-rec'),
  aiSelect: $('ai-select'),
  aiModelHint: $('ai-model-hint'),
  aiKeyPanel: $('ai-key-panel'),
  aiKeyLabel: $('ai-key-label'),
  aiKey: $('ai-key'),
  btnAiSaveKey: $('btn-ai-save-key'),
  aiKeyStatus: $('ai-key-status'),
  aiKeyHelp: $('ai-key-help'),
  aiTaskButtons: Array.from(document.querySelectorAll('[data-ai-task]')),
  aiCustom: $('ai-custom'),
  btnAiRun: $('btn-ai-run'),
  aiResult: $('ai-result'),
  aiResultTitle: $('ai-result-title'),
  aiResultModel: $('ai-result-model'),
  aiResultBody: $('ai-result-body'),
  aiRunStatus: $('ai-run-status'),
  aiRunStatusText: $('ai-run-status-text'),
  btnAiCancel: $('btn-ai-cancel'),
  btnAiCopy: $('btn-ai-copy'),
  btnAiClose: $('btn-ai-close'),
  meterBar: $('meter-bar'),
  statDuration: $('stat-duration'),
  statSegments: $('stat-segments'),
  statLatency: $('stat-latency'),
  transcriptBody: $('transcript-body'),
  emptyState: $('empty-state'),
  transcriptCount: $('transcript-count'),
  btnCopy: $('btn-copy'),
  btnExport: $('btn-export'),
  exportMenu: $('export-menu'),
  btnClear: $('btn-clear'),
  pendingIndicator: $('pending-indicator'),
  liveLabel: $('live-label'),
  toasts: $('toasts'),
  // Barra lateral de comandos e configurações gerais
  railItems: Array.from(document.querySelectorAll('.rail-item')),
  settingsDialog: $('settings-dialog'),
  setLang: $('set-lang'),
  setRecordToggle: $('set-record-toggle'),
  setRecordFormat: $('set-record-format'),
  btnClearData: $('btn-clear-data'),
  setVersion: $('set-version'),
};

const HINTS = {
  meet: 'Compartilhe a <strong>aba do Meet</strong> com a opção “Compartilhar áudio da aba”.',
  system:
    'Compartilhe a <strong>janela ou a tela</strong> do Teams/Zoom marcando “Compartilhar som do sistema”. ' +
    'Se a opção não aparecer, compartilhe a <strong>tela inteira</strong>.',
};

// ---------------------------------------------------------------- Estado

const segmenter = new Segmenter();
const transcriber = new Transcriber();
const transcript = new Transcript();

const state = {
  source: 'meet',
  mode: null, // null | 'live' | 'demo' | 'file'
  paused: false,
  capture: null,
  demoFeed: null,
  fileFeed: null,
  nextId: 1,
  loadPromise: null,
  loadKey: null,
  demoLoading: false,
  fileLoading: false,
  fileName: '',
  filePct: 0,
  lastDropToast: 0,
  following: true,
  recorder: null, // VideoRecorder da sessão ao vivo (quando "gravar vídeo" está ativo)
  recordFormats: [],
  aiRunning: false,
  aiAbort: null,
};

// ---------------------------------------------------------------- Toasts

function toast(message, type = 'info', ms = 5200) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  els.toasts.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 350);
  }, ms);
}

// ---------------------------------------------------------------- Modelo

/** Nome do modelo nos metadados exportados (JSON). */
function exportModelName(modelKey) {
  return isGeminiModel(modelKey) ? geminiModelId(modelKey) : `whisper-${modelKey}`;
}

/** Mostra/esconde o painel da chave e ajusta o rótulo do campo. */
function updateGeminiPanel() {
  const on = isGeminiModel(els.modelSelect.value);
  els.geminiPanel.classList.toggle('hidden', !on);
  els.modelFieldLabel.textContent = on ? 'Modelo Gemini (nuvem)' : 'Modelo Whisper (local)';
  if (on) {
    const saved = getStoredKey();
    els.geminiKeyStatus.textContent = saved ? '✔ Chave salva neste navegador.' : '';
    els.geminiKeyStatus.classList.toggle('ok', !!saved);
  }
}

function saveGeminiKey() {
  const value = els.geminiKey.value.trim();
  if (!value) {
    toast('Cole a chave da API do Gemini — crie uma em aistudio.google.com/apikeys.', 'warn');
    els.geminiKey.focus();
    return;
  }
  storeKey(value);
  els.geminiKey.value = '';
  els.geminiKeyStatus.textContent = 'Chave salva · verificando…';
  els.geminiKeyStatus.classList.remove('ok');
  toast('Chave do Gemini salva neste navegador.', 'ok', 3000);
  if (isGeminiModel(els.modelSelect.value)) {
    startLoad(els.modelSelect.value).catch(() => {});
  }
  if (currentAiModel()?.provider === 'gemini') updateAiPanel();
}

function startLoad(key) {
  if (state.loadPromise && state.loadKey === key) return state.loadPromise;
  state.loadKey = key;
  const promise = transcriber.load(key);
  state.loadPromise = promise;
  promise
    .finally(() => {
      if (state.loadPromise === promise) {
        state.loadPromise = null;
        state.loadKey = null;
      }
    })
    .catch(() => {
      /* tratado pelos chamadores / eventos de status */
    });
  return promise;
}

async function ensureModel() {
  const key = els.modelSelect.value;
  if (transcriber.ready && transcriber.modelKey === key) return true;
  try {
    await startLoad(key);
    return transcriber.ready;
  } catch {
    return false;
  }
}

function setModelStatus(phase, detail = {}) {
  const bar = els.modelBar;
  const text = els.modelStatusText;
  text.className = '';
  els.btnRetryModel.classList.add('hidden');

  switch (phase) {
    case 'downloading': {
      if (detail.percent == null) {
        bar.classList.add('indeterminate');
        bar.style.width = '0%';
        text.textContent = 'Baixando modelo…';
      } else {
        bar.classList.remove('indeterminate');
        bar.style.width = `${detail.percent}%`;
        text.textContent =
          `Baixando modelo… ${detail.percent}%` + (detail.file ? ` · ${detail.file}` : '');
      }
      els.modelSelect.disabled = true;
      els.btnStart.disabled = true;
      els.pillModel.textContent = 'baixando modelo…';
      els.pillModel.className = 'pill pill-warn';
      break;
    }
    case 'checking': {
      bar.classList.add('indeterminate');
      bar.style.width = '0%';
      text.textContent = 'Verificando a chave do Gemini…';
      els.modelSelect.disabled = true;
      els.btnStart.disabled = true;
      els.pillModel.textContent = 'verificando chave…';
      els.pillModel.className = 'pill pill-warn';
      updateDevicePill();
      break;
    }
    case 'need-key': {
      bar.classList.remove('indeterminate');
      bar.style.width = '0%';
      text.classList.add('warn');
      text.textContent = 'Informe a chave da API do Gemini para liberar a transcrição.';
      els.modelSelect.disabled = false;
      els.btnStart.disabled = true;
      els.pillModel.textContent = 'chave pendente';
      els.pillModel.className = 'pill pill-warn';
      updateDevicePill();
      break;
    }
    case 'compiling':
      bar.classList.add('indeterminate');
      text.textContent = 'Otimizando a IA (compilando para a GPU)…';
      els.btnStart.disabled = true;
      break;
    case 'ready': {
      bar.classList.remove('indeterminate');
      bar.style.width = '100%';
      text.classList.add('ok');
      const label = modelLabel(transcriber.modelKey);
      text.textContent = isGeminiModel(transcriber.modelKey)
        ? `Pronto · ${label} · nuvem (Google)`
        : `Pronto · ${label} · ${transcriber.deviceLabel}`;
      els.modelSelect.disabled = false;
      els.btnStart.disabled = !!state.mode;
      els.pillModel.textContent = label;
      els.pillModel.className = 'pill pill-ok';
      updateDevicePill();
      break;
    }
    case 'error':
      bar.classList.remove('indeterminate');
      bar.style.width = '0%';
      text.classList.add('err');
      text.textContent = detail.message || 'Falha ao carregar o modelo.';
      els.btnRetryModel.classList.remove('hidden');
      els.modelSelect.disabled = false;
      els.btnStart.disabled = true;
      els.pillModel.textContent = 'modelo com erro';
      els.pillModel.className = 'pill pill-warn';
      updateDevicePill();
      break;
  }
}

function updateDevicePill() {
  const pill = els.pillDevice;
  if (transcriber.device === 'cloud') {
    pill.textContent = 'Google AI · nuvem';
    pill.className = 'pill pill-ok';
  } else if (transcriber.device === 'webgpu') {
    pill.textContent = 'WebGPU · GPU';
    pill.className = 'pill pill-ok';
  } else if (transcriber.device === 'wasm') {
    pill.textContent = 'WASM · CPU (mais lento)';
    pill.className = 'pill pill-warn';
  } else if (navigator.gpu) {
    pill.textContent = 'WebGPU disponível';
    pill.className = 'pill pill-ok';
  } else {
    pill.textContent = 'Sem WebGPU · será CPU';
    pill.className = 'pill pill-warn';
  }
}

// ---------------------------------------------------------------- Sessão

function beginSession(mode, label) {
  state.mode = mode;
  state.paused = false;
  segmenter.reset();
  state.following = true;

  document.body.classList.add('is-live');
  els.btnStart.classList.add('live');
  els.btnStartLabel.textContent = 'Parar transcrição';
  els.btnStartIco.textContent = '■';
  els.btnStart.disabled = false;
  els.btnPause.disabled = false;
  els.btnPause.textContent = 'Pausar';
  els.btnDemo.disabled = true;
  els.btnFile.disabled = true;
  els.recordToggle.disabled = true;
  els.recordFormat.disabled = true;
  if (mode === 'file') els.btnPause.disabled = true; // pausar não faz sentido em arquivo
  els.liveLabel.textContent = label;
  els.liveLabel.classList.remove('hidden');
}

function stopSession() {
  if (!state.mode) return;

  // A gravação do vídeo é finalizada primeiro (monta o arquivo) e só então
  // a captura é encerrada — parar as tracks antes perderia o final do vídeo.
  const recorder = state.recorder;
  const capture = state.capture;
  state.recorder = null;
  state.capture = null;
  if (recorder) {
    recorder
      .stop()
      .then((blob) => {
        if (blob && blob.size > 0) {
          downloadVideo(blob);
          toast(`Vídeo da chamada salvo (${formatBytes(blob.size)}).`, 'ok', 6000);
        } else {
          toast('A gravação do vídeo terminou vazia — nada para salvar.', 'warn');
        }
      })
      .catch(() => toast('Não foi possível finalizar a gravação do vídeo.', 'error'))
      .finally(() => capture?.stop());
  } else {
    capture?.stop();
  }

  state.demoFeed?.stop();
  state.demoFeed = null;
  state.fileFeed?.stop();
  state.fileFeed = null;
  els.fileProgress.classList.add('hidden');

  segmenter.flush(); // emite o último trecho aberto, se houver

  state.mode = null;
  state.paused = false;

  document.body.classList.remove('is-live');
  els.btnStart.classList.remove('live');
  els.btnStartLabel.textContent = 'Iniciar transcrição';
  els.btnStartIco.textContent = '●';
  els.btnStart.disabled = !transcriber.ready;
  els.btnPause.disabled = true;
  els.btnPause.textContent = 'Pausar';
  els.btnDemo.disabled = false;
  els.btnFile.disabled = false;
  els.recordToggle.disabled = false;
  els.recordFormat.disabled = false;
  els.liveLabel.classList.add('hidden');
}

async function toggleStart() {
  if (state.mode) {
    stopSession();
    return;
  }

  els.btnStart.disabled = true;
  try {
    const ok = await ensureModel();
    if (!ok) {
      toast('A IA ainda não está pronta. Verifique o status do modelo.', 'error');
      return;
    }
    await startLive();
  } finally {
    if (!state.mode) els.btnStart.disabled = !transcriber.ready;
  }
}

async function startLive() {
  const capture = new AudioCapture();

  capture.addEventListener('chunk', (event) => {
    segmenter.push(event.detail);
  });
  capture.addEventListener('ended', () => {
    if (state.mode === 'live') {
      stopSession();
      toast('Compartilhamento encerrado.', 'warn');
    }
  });

  try {
    // Com gravação ativada pedimos mais frames (30 fps) para o vídeo sair fluido.
    await capture.start(state.source, { video: els.recordToggle.checked });
  } catch (error) {
    capture.stop();
    if (error.code === 'cancelled') {
      toast('Compartilhamento cancelado.', 'info', 3000);
    } else if (error.code === 'no-audio') {
      toast(error.message, 'error', 12000);
    } else {
      toast(error.message ?? String(error), 'error', 9000);
    }
    return;
  }

  state.capture = capture;
  beginSession(
    'live',
    state.source === 'meet' ? 'Ao vivo · Google Meet' : 'Ao vivo · áudio do sistema',
  );
  maybeStartRecording(capture);
}

/** Inicia a gravação do vídeo da chamada, se o usuário ativou a opção. */
function maybeStartRecording(capture) {
  if (!els.recordToggle.checked) return;

  const stream = capture.mediaStream;
  const videoTrack = stream?.getVideoTracks?.()[0];
  if (!videoTrack || videoTrack.readyState !== 'live') {
    toast(
      'Sem vídeo na captura: a gravação foi ignorada. Compartilhe também o vídeo da aba/tela ' +
        '(no Chrome, marque “Compartilhar vídeo da aba”).',
      'warn',
      9000,
    );
    return;
  }

  const format =
    state.recordFormats.find((f) => f.id === els.recordFormat.value && f.supported) ||
    state.recordFormats.find((f) => f.supported);
  try {
    const recorder = new VideoRecorder(stream, format?.mime);
    recorder.addEventListener('error', (event) => {
      toast(`Erro na gravação do vídeo: ${event.detail?.message ?? event.detail}`, 'error', 8000);
    });
    recorder.start();
    state.recorder = recorder;
    toast(
      `Gravando o vídeo da chamada (${format?.label ?? 'formato padrão'}) — o arquivo é baixado ao parar.`,
      'ok',
      5000,
    );
  } catch (error) {
    state.recorder = null;
    toast(`Não foi possível gravar o vídeo: ${error?.message ?? error}`, 'error', 8000);
  }
}

async function runDemo() {
  if (state.mode || state.demoLoading) return;

  state.demoLoading = true;
  els.btnDemo.disabled = true;
  try {
    const ok = await ensureModel();
    if (!ok) throw new Error('A IA ainda não está pronta. Verifique o status do modelo.');

    const pcm = await loadDemoAudio();
    beginSession('demo', 'Demonstração · áudio de exemplo');
    state.demoFeed = startDemoFeed(pcm, segmenter, {
      onDone: () => {
        if (state.mode === 'demo') {
          stopSession();
          toast('Demonstração concluída.', 'ok', 3500);
        }
      },
    });
  } catch (error) {
    toast(error.message ?? String(error), 'error');
    els.btnDemo.disabled = false;
  } finally {
    state.demoLoading = false;
  }
}

// --------------------------------------------------- Áudio gravado (arquivo)

function renderFileProgress() {
  if (state.mode !== 'file') return;
  const pending = transcriber.pending;
  els.fileProgressText.textContent =
    state.filePct >= 100
      ? `Áudio carregado — finalizando…${pending > 0 ? ` ${pending} trecho(s) na fila` : ''}`
      : `Transcrevendo arquivo… ${state.filePct}% do áudio${pending > 0 ? ` · ${pending} na fila` : ''}`;
}

function updateFileProgress(fraction) {
  state.filePct = Math.min(100, Math.round(fraction * 100));
  els.fileBar.style.width = `${state.filePct}%`;
  renderFileProgress();
}

async function runFileTranscription(file) {
  if (state.mode || state.demoLoading || state.fileLoading) {
    toast('Aguarde a transcrição atual terminar antes de carregar outro arquivo.', 'warn');
    return;
  }

  state.fileLoading = true;
  els.btnFile.disabled = true;
  els.btnDemo.disabled = true;
  try {
    toast(`Lendo "${file.name}"…`, 'info', 4000);
    const ok = await ensureModel();
    if (!ok) throw new Error('A IA ainda não está pronta. Verifique o status do modelo.');

    const { pcm } = await loadAudioFile(file);

    state.fileName = file.name;
    state.filePct = 0;
    beginSession('file', `Arquivo · ${file.name}`);
    els.fileProgress.classList.remove('hidden');
    updateFileProgress(0);

    state.fileFeed = startFileFeed(pcm, segmenter, {
      canPush: () => transcriber.pending < 4,
      onProgress: updateFileProgress,
      onDone: () => {
        state.fileFeed = null;
        if (state.mode !== 'file') return;
        // Aguarda a fila do transcritor terminar antes de encerrar a sessão.
        const waiter = setInterval(() => {
          if (state.mode !== 'file') {
            clearInterval(waiter);
            return;
          }
          if (transcriber.pending === 0) {
            clearInterval(waiter);
            stopSession();
            toast(
              'Transcrição do arquivo concluída. Use "Exportar → Texto com horários (.txt)" para salvar.',
              'ok',
              6500,
            );
          }
        }, 300);
      },
    });
  } catch (error) {
    toast(error.message ?? String(error), 'error', 9000);
  } finally {
    state.fileLoading = false;
    if (!state.mode) {
      els.btnFile.disabled = false;
      els.btnDemo.disabled = false;
    }
  }
}

function togglePause() {
  if (!state.mode) return;
  state.paused = !state.paused;
  segmenter.muted = state.paused;
  if (state.recorder) {
    if (state.paused) state.recorder.pause();
    else state.recorder.resume();
  }
  els.btnPause.textContent = state.paused ? 'Retomar' : 'Pausar';
  toast(state.paused ? 'Captura pausada.' : 'Captura retomada.', 'info', 1800);
}

// ---------------------------------------------------------------- Transcrição

function autoscroll() {
  if (!state.following) return;
  const body = els.transcriptBody;
  body.scrollTop = body.scrollHeight;
}

function addPendingRow(segment) {
  els.emptyState.classList.add('hidden');
  const row = document.createElement('div');
  row.className = 'entry pending';
  row.dataset.id = String(segment.id);

  const ts = document.createElement('time');
  ts.className = 'ts';
  ts.textContent = formatClock(segment.t0);

  const text = document.createElement('p');
  text.className = 'text';
  text.textContent = 'transcrevendo…';

  row.append(ts, text);
  els.transcriptBody.appendChild(row);
  autoscroll();
  return row;
}

function finalizeRow(segment, text, ms) {
  const row = document.querySelector(`.entry[data-id="${segment.id}"]`);
  if (!row) return;

  if (!text) {
    row.remove(); // ruído/silêncio: descarta
    updateEmptyState();
    return;
  }

  row.classList.remove('pending');
  const textEl = row.querySelector('.text');
  textEl.textContent = text;
  row.title = `latência de transcrição: ${ms} ms`;

  transcript.add({ id: segment.id, t0: segment.t0, t1: segment.t1, text, ms });
  updateStats();
  autoscroll();
}

function updateEmptyState() {
  const hasEntries = !!els.transcriptBody.querySelector('.entry:not(.pending)');
  els.emptyState.classList.toggle('hidden', hasEntries);
}

function updateStats() {
  els.statSegments.textContent = String(transcript.count);
  const avg = transcriber.averageLatency;
  els.statLatency.textContent = avg == null ? '—' : `${avg} ms`;
  els.transcriptCount.textContent =
    transcript.count > 0
      ? `(${transcript.count} trecho${transcript.count > 1 ? 's' : ''} · ${transcript.chars} caracteres)`
      : '';
}

// ---------------------------------------------------------------- Eventos

segmenter.addEventListener('segment', (event) => {
  const segment = event.detail;
  segment.id = state.nextId++;
  transcriber.submit(segment);
});

transcriber.addEventListener('start', (event) => {
  addPendingRow(event.detail.segment);
});

transcriber.addEventListener('result', (event) => {
  const { segment, text, ms } = event.detail;
  finalizeRow(segment, text, ms);
});

transcriber.addEventListener('error', (event) => {
  const { segment, message } = event.detail;
  const row = document.querySelector(`.entry[data-id="${segment.id}"]`);
  row?.remove();
  updateEmptyState();
  toast(`Erro na transcrição: ${message}`, 'error', 8000);
});

transcriber.addEventListener('dropped', () => {
  const now = Date.now();
  if (now - state.lastDropToast > 6000) {
    state.lastDropToast = now;
    toast('Muitos trechos na fila: os mais antigos foram descartados.', 'warn');
  }
});

transcriber.addEventListener('status', (event) => {
  setModelStatus(event.detail.phase, event.detail);

  // Espelha o resultado da verificação no painel da chave (Gemini).
  if (isGeminiModel(els.modelSelect.value)) {
    const phase = event.detail.phase;
    if (phase === 'ready') {
      els.geminiKeyStatus.textContent = '✔ Chave válida — pronta para transcrever.';
      els.geminiKeyStatus.classList.add('ok');
    } else if (phase === 'error') {
      els.geminiKeyStatus.textContent = '✖ Chave recusada — confira e salve de novo.';
      els.geminiKeyStatus.classList.remove('ok');
    } else if (phase === 'need-key') {
      els.geminiKeyStatus.textContent = '';
      els.geminiKeyStatus.classList.remove('ok');
    }
  }
});

// ---------------------------------------------------------------- Interface

els.sourceCards.forEach((card) => {
  card.addEventListener('click', () => {
    if (state.mode) {
      toast('Pare a transcrição antes de trocar a fonte de áudio.', 'warn');
      return;
    }
    state.source = card.dataset.source;
    els.sourceCards.forEach((c) => {
      const selected = c === card;
      c.classList.toggle('selected', selected);
      c.setAttribute('aria-checked', String(selected));
    });
    els.sourceHint.innerHTML = HINTS[state.source];
  });
});

els.modelSelect.addEventListener('change', () => {
  const key = els.modelSelect.value;
  try {
    localStorage.setItem('transcriptall.model', key);
  } catch {
    /* localStorage indisponível */
  }
  updateGeminiPanel();
  transcript.model = exportModelName(key);
  startLoad(key).catch(() => {});
});

els.btnSaveKey.addEventListener('click', saveGeminiKey);
els.geminiKey.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveGeminiKey();
  }
});

els.btnRetryModel.addEventListener('click', () => {
  startLoad(els.modelSelect.value).catch(() => {});
});

els.langSelect.addEventListener('change', () => {
  transcriber.language = els.langSelect.value;
  transcript.language = els.langSelect.value;
  try {
    localStorage.setItem('transcriptall.lang', els.langSelect.value);
  } catch {
    /* localStorage indisponível */
  }
});

els.btnStart.addEventListener('click', () => {
  toggleStart().catch((e) => toast(e?.message ?? String(e), 'error'));
});

els.btnPause.addEventListener('click', togglePause);

els.btnDemo.addEventListener('click', () => {
  runDemo().catch((e) => toast(e?.message ?? String(e), 'error'));
});

els.btnFile.addEventListener('click', () => {
  els.fileInput.click();
});

els.fileInput.addEventListener('change', () => {
  const file = els.fileInput.files?.[0];
  els.fileInput.value = ''; // permite escolher o mesmo arquivo de novo
  if (!file) return;
  runFileTranscription(file).catch((e) => toast(e?.message ?? String(e), 'error', 9000));
});

async function copyViaTextarea(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

els.btnCopy.addEventListener('click', async () => {
  if (transcript.count === 0) {
    toast('Nada para copiar ainda.', 'info', 2500);
    return;
  }
  const text = transcript.toPlainText();
  try {
    await navigator.clipboard.writeText(text);
    toast('Transcrição copiada para a área de transferência.', 'ok', 3000);
  } catch {
    if (await copyViaTextarea(text)) {
      toast('Transcrição copiada para a área de transferência.', 'ok', 3000);
    } else {
      toast('Não foi possível copiar automaticamente.', 'error');
    }
  }
});

const EXPORTS = {
  txt: { ext: 'txt', mime: 'text/plain;charset=utf-8', build: () => transcript.toTXT() },
  srt: { ext: 'srt', mime: 'application/x-subrip;charset=utf-8', build: () => transcript.toSRT() },
  vtt: { ext: 'vtt', mime: 'text/vtt;charset=utf-8', build: () => transcript.toVTT() },
  json: { ext: 'json', mime: 'application/json;charset=utf-8', build: () => transcript.toJSON() },
};

function closeExportMenu() {
  els.exportMenu.classList.add('hidden');
  els.btnExport.setAttribute('aria-expanded', 'false');
}

els.btnExport.addEventListener('click', (event) => {
  event.stopPropagation();
  const open = els.exportMenu.classList.toggle('hidden');
  els.btnExport.setAttribute('aria-expanded', String(!open));
});

els.exportMenu.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-format]');
  if (!button) return;
  closeExportMenu();

  if (transcript.count === 0) {
    toast('Nada para exportar ainda.', 'info', 2500);
    return;
  }

  const format = EXPORTS[button.dataset.format];
  const blob = new Blob([format.build()], { type: format.mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('') +
    '-' +
    [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map((n) => String(n).padStart(2, '0'))
      .join('');
  link.href = url;
  link.download = `transcriptall-${stamp}.${format.ext}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(`Arquivo .${format.ext} exportado.`, 'ok', 3000);
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('.dropdown')) closeExportMenu();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeExportMenu();
});

els.btnClear.addEventListener('click', () => {
  transcript.clear();
  els.transcriptBody
    .querySelectorAll('.entry:not(.pending)')
    .forEach((row) => row.remove());
  updateEmptyState();
  updateStats();
  toast('Transcrição limpa.', 'info', 2200);
});

// Segue a rolagem automática apenas quando o usuário está no fim
els.transcriptBody.addEventListener('scroll', () => {
  const body = els.transcriptBody;
  state.following = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
});

window.addEventListener('beforeunload', () => {
  state.capture?.stop();
  state.demoFeed?.stop();
  state.fileFeed?.stop();
});

// ---------------------------------------------------------------- Relógio / medidor

setInterval(() => {
  els.statDuration.textContent = formatClock(segmenter.seconds);
  els.meterBar.style.width = `${segmenter.levelPct}%`;
  els.pendingIndicator.classList.toggle('hidden', transcriber.pending === 0);
  if (state.mode === 'file') renderFileProgress();

  // Cronômetro da gravação do vídeo (topo)
  const recorder = state.recorder;
  if (recorder && recorder.recording) {
    const clock = formatClock(Math.floor(recorder.elapsedMs / 1000));
    const label = recorder.paused ? `gravando (pausado) ${clock}` : `gravando ${clock}`;
    if (els.pillRec.textContent !== label) els.pillRec.textContent = label;
    els.pillRec.classList.remove('hidden');
  } else {
    els.pillRec.classList.add('hidden');
  }
}, 150);

// ------------------------------------------------- Gravação do vídeo

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Baixa o Blob do vídeo da chamada com nome e extensão corretos. */
function downloadVideo(blob) {
  const mime = blob.type || '';
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  const now = new Date();
  const stamp =
    [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join(
      '',
    ) +
    '-' +
    [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `transcriptall-video-${stamp}.${ext}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

function initRecordFormats() {
  state.recordFormats = detectFormats();
  els.recordFormat.innerHTML = '';
  for (const format of state.recordFormats) {
    const option = document.createElement('option');
    option.value = format.id;
    option.textContent = format.supported
      ? `${format.label}${format.recommended ? ' · recomendado' : ''}`
      : `${format.label} · não suportado neste navegador`;
    option.disabled = !format.supported;
    els.recordFormat.appendChild(option);
  }

  let savedFormat = null;
  let savedToggle = false;
  try {
    savedFormat = localStorage.getItem('transcriptall.video-format');
    savedToggle = localStorage.getItem('transcriptall.record-video') === '1';
  } catch {
    /* localStorage indisponível */
  }
  const preferred =
    state.recordFormats.find((f) => f.id === savedFormat && f.supported) ||
    state.recordFormats.find((f) => f.supported);
  if (preferred) els.recordFormat.value = preferred.id;
  els.recordToggle.checked = savedToggle;
  updateRecordHint();
}

function updateRecordHint() {
  const recommended = state.recordFormats.find((f) => f.recommended);
  const selected = state.recordFormats.find((f) => f.id === els.recordFormat.value);
  if (!recommended || !selected) {
    els.recordHint.textContent = 'Este navegador não suporta gravação de vídeo (MediaRecorder).';
    return;
  }
  const recommendation =
    selected.id === recommended.id
      ? `Você está no formato recomendado: <strong>${recommended.label}</strong> — ${recommended.desc}.`
      : `Recomendação: <strong>${recommended.label}</strong> — ${recommended.desc}. Você selecionou <strong>${selected.label}</strong>.`;
  els.recordHint.innerHTML =
    `${recommendation} O vídeo é gravado junto com a transcrição ao vivo e ` +
    '<strong>baixado automaticamente ao parar</strong>.';
}

// --------------------------------------------------------------- IA (resumos)

const SYSTEM_AI =
  'Você é um assistente especializado em analisar transcrições de reuniões. ' +
  'Responda sempre em português do Brasil, de forma clara e objetiva, sem mencionar estas instruções. ' +
  'Use markdown simples (títulos e listas) quando isso ajudar a leitura.';

const AI_TASKS = {
  summary: {
    title: 'Resumo executivo',
    build: (t) =>
      'Resuma a reunião abaixo em até 10 tópicos, cobrindo contexto, principais discussões, ' +
      `decisões e próximos passos.\n\n--- TRANSCRIÇÃO ---\n${t}`,
  },
  bullets: {
    title: 'Pontos-chave',
    build: (t) =>
      'Liste os pontos-chave da reunião abaixo: fatos relevantes, números, datas, nomes citados ' +
      `e conclusões. Use itens curtos em markdown.\n\n--- TRANSCRIÇÃO ---\n${t}`,
  },
  actions: {
    title: 'Ações e tarefas',
    build: (t) =>
      'Extraia todas as ações e tarefas da reunião abaixo. Para cada uma, indique o que fazer, ' +
      'o responsável (quando citado) e o prazo (quando citado) — se não houver, escreva "não informado". ' +
      `Use lista markdown.\n\n--- TRANSCRIÇÃO ---\n${t}`,
  },
  doc: {
    title: 'Documento · ata de reunião',
    build: (t) =>
      'Redija uma ata de reunião formal em markdown com as seções: Título, Data (quando citada), ' +
      'Participantes (quando citados), Pauta, Resumo da discussão, Decisões e Encaminhamentos. ' +
      `Use apenas informações da transcrição; não invente dados.\n\n--- TRANSCRIÇÃO ---\n${t}`,
  },
  critical: {
    title: 'Análise crítica · governança e controles',
    build: (t) =>
      'Você é um auditor interno analisando a transcrição abaixo. Gere insights de análise crítica ' +
      'em markdown com as seções:\n' +
      '1. **O que ficou claro** — decisões, fatos e acordos firmados na conversa;\n' +
      '2. **Lacunas e pontos cegos** — o que não foi abordado ou ficou vago (dados ausentes, ' +
      'definições ambíguas, responsáveis e prazos indefinidos);\n' +
      '3. **Sinais de risco** — riscos operacionais, de conformidade, financeiros ou de fraude ' +
      'mencionados ou implícitos, com dono e impacto quando inferíveis;\n' +
      '4. **Controles ausentes ou frágeis** — etapas sem verificação, aprovação, segregação de ' +
      'funções, evidência ou trilha de auditoria;\n' +
      '5. **Tensões e contradições** — opiniões conflitantes, promessas sem prazo, decisões sem ' +
      'registro ou rastreabilidade.\n' +
      'Cite em cada insight o trecho da fala que o sustenta. Não invente informações: ' +
      'se algo não está na transcrição, é uma lacuna — declare como tal.\n\n' +
      `--- TRANSCRIÇÃO ---\n${t}`,
  },
  questions: {
    title: 'Perguntas sugeridas · auditoria interna',
    build: (t) =>
      'Com base no tema discutido na transcrição abaixo, sugira perguntas de aprofundamento para ' +
      'uma conversa de mapeamento de processos e auditoria interna. Organize em markdown nas seções:\n' +
      '1. **Mapeamento de processos** — fluxo, entradas e saídas, responsáveis, gargalos e ' +
      'pontos de handoff;\n' +
      '2. **Riscos** — identificação e avaliação (probabilidade, impacto, dono do risco, ' +
      'cenários de perda ou fraude);\n' +
      '3. **Controles** — controles preventivos e detectivos, evidências de operação, ' +
      'segregação de funções, aprovações e trilhas de auditoria;\n' +
      '4. **Governança** — alinhamento a políticas, indicadores, escalonamento, conformidade ' +
      'e tomada de decisão.\n' +
      'Para cada pergunta, acrescente em 1 linha por que ela é relevante para o que foi discutido. ' +
      'Priorize as 12–15 mais relevantes; não repita perguntas genéricas já respondidas na conversa ' +
      'e não invente fatos ausentes da transcrição.\n\n' +
      `--- TRANSCRIÇÃO ---\n${t}`,
  },
  topic: {
    title: 'Análise do tema discutido',
    build: (t) =>
      'Analise o tema central da conversa na transcrição abaixo e responda em markdown com as seções:\n' +
      '1. **Tema e contexto** — qual é o assunto central e por que está sendo tratado agora;\n' +
      '2. **Argumentos e posições** — o que é sustentado em cada lado (cite quem falou, quando citado);\n' +
      '3. **Evidências citadas** — números, fatos, prazos e referências usados nos argumentos;\n' +
      '4. **Divergências** — onde há discordância, ambiguidade ou informações conflitantes;\n' +
      '5. **Conclusões e pendências** — o que ficou decidido sobre o tema e o que permanece em aberto.\n' +
      'Use apenas informações da transcrição; o que não estiver nela é lacuna — declare como tal.\n\n' +
      `--- TRANSCRIÇÃO ---\n${t}`,
  },
};

function currentAiModel() {
  return findAiModel(els.aiSelect?.value);
}

function initAiSelect() {
  const byGroup = new Map();
  for (const model of AI_MODELS) {
    if (!byGroup.has(model.group)) byGroup.set(model.group, []);
    byGroup.get(model.group).push(model);
  }

  const fragment = document.createDocumentFragment();
  for (const group of AI_GROUPS) {
    const list = byGroup.get(group.key);
    if (!list) continue;
    list.sort((a, b) => a.rank - b.rank);
    const optgroup = document.createElement('optgroup');
    optgroup.label = group.label;
    for (const model of list) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.disabled
        ? `${model.name} · só no app OpenCode`
        : `${model.name}${model.tag ? ` — ${model.tag}` : ''}`;
      option.disabled = !!model.disabled;
      optgroup.appendChild(option);
    }
    fragment.appendChild(optgroup);
  }
  els.aiSelect.appendChild(fragment);

  let saved = null;
  try {
    saved = localStorage.getItem('transcriptall.ai-model');
  } catch {
    /* localStorage indisponível */
  }
  const valid = AI_MODELS.find((m) => m.id === saved && !m.disabled);
  els.aiSelect.value = valid ? valid.id : DEFAULT_AI_MODEL;
}

function updateAiPanel() {
  const model = currentAiModel();
  if (!model || model.disabled) return;
  const provider = PROVIDERS[model.provider];

  els.aiModelHint.innerHTML =
    `${model.note} <strong>· ${provider.label}</strong>` + (model.tag ? ` · ${model.tag}` : '');

  const savedKey = getAiKey(model.provider);
  els.aiKeyPanel.classList.remove('hidden');
  els.aiKeyLabel.textContent = `Chave da API — ${provider.label}`;
  els.aiKey.placeholder = provider.keyHint;
  els.aiKeyHelp.innerHTML = provider.keyHelp;
  els.aiKeyStatus.textContent = savedKey ? '✔ Chave salva neste navegador.' : '';
  els.aiKeyStatus.classList.toggle('ok', !!savedKey);
  els.aiKey.value = '';
  updateAiButtons();
}

function updateAiButtons() {
  els.btnAiRun.disabled = state.aiRunning;
  for (const button of els.aiTaskButtons) button.disabled = state.aiRunning;
  els.aiSelect.disabled = state.aiRunning;
}

async function saveAiKey() {
  const model = currentAiModel();
  if (!model || model.disabled) return;
  const provider = PROVIDERS[model.provider];
  const value = els.aiKey.value.trim();
  if (!value) {
    toast(`Cole a chave da API do ${provider.label} — crie uma em ${provider.keyUrl.replace('https://', '')}.`, 'warn');
    els.aiKey.focus();
    return;
  }

  setAiKey(model.provider, value);
  els.aiKey.value = '';
  els.aiKeyStatus.textContent = 'Chave salva · verificando…';
  els.aiKeyStatus.classList.remove('ok');

  const result = await verifyProvider(model.provider, value);
  if (result.ok) {
    els.aiKeyStatus.textContent = '✔ Chave válida — pronta para gerar resumos.';
    els.aiKeyStatus.classList.add('ok');
    toast(`Chave do ${provider.label} salva e validada.`, 'ok', 3500);
    // A chave do Gemini é compartilhada com a transcrição: se ela estava
    // pendente no passo 2, recarrega o modelo agora.
    if (model.provider === 'gemini' && isGeminiModel(els.modelSelect.value)) {
      startLoad(els.modelSelect.value).catch(() => {});
    }
  } else {
    els.aiKeyStatus.textContent = `✖ ${result.message}`;
    els.aiKeyStatus.classList.remove('ok');
    toast(`Chave recusada: ${result.message}`, 'error', 8000);
  }
}

async function runAiTask(taskKey) {
  if (state.aiRunning) return;
  const model = currentAiModel();
  if (!model || model.disabled) return;

  if (transcript.count === 0) {
    toast('Faça a transcrição primeiro — a IA precisa do texto para gerar o resumo.', 'warn');
    return;
  }
  const provider = PROVIDERS[model.provider];
  if (!getAiKey(model.provider)) {
    els.aiKeyPanel.classList.remove('hidden');
    els.aiKey.focus();
    toast(`Informe a chave da API do ${provider.label} para usar esta IA.`, 'warn');
    return;
  }

  let prompt;
  let title;
  if (taskKey === 'custom') {
    prompt = els.aiCustom.value.trim();
    if (!prompt) {
      toast('Escreva o que você quer que a IA faça com a transcrição.', 'warn');
      els.aiCustom.focus();
      return;
    }
    title = 'Pedido personalizado';
  } else {
    const task = AI_TASKS[taskKey];
    if (!task) return;
    title = task.title;
    prompt = task.build(transcript.toTXT());
  }

  state.aiRunning = true;
  state.aiAbort = new AbortController();
  updateAiButtons();

  els.aiResult.classList.remove('hidden');
  els.aiResultTitle.textContent = title;
  els.aiResultModel.textContent = `${model.name} · ${provider.label}`;
  els.aiResultBody.textContent = '';
  els.aiRunStatusText.textContent = `Gerando com ${model.name}… isso pode levar alguns segundos.`;
  els.aiRunStatus.classList.remove('hidden');
  els.btnAiCancel.classList.remove('hidden');

  try {
    const text = await generateText({
      providerId: model.provider,
      model: model.model,
      system: SYSTEM_AI,
      prompt,
      signal: state.aiAbort.signal,
    });
    els.aiResultBody.textContent = text;
    els.aiRunStatus.classList.add('hidden');
    toast(`"${title}" gerado com ${model.name}.`, 'ok', 4500);
  } catch (error) {
    els.aiRunStatus.classList.add('hidden');
    if (error?.name === 'AbortError') {
      els.aiResultBody.textContent = 'Geração cancelada.';
      toast('Geração cancelada.', 'info', 3000);
    } else {
      els.aiResultBody.textContent = `Erro: ${error.message}`;
      toast(`Erro na IA: ${error.message}`, 'error', 9000);
    }
  } finally {
    state.aiRunning = false;
    state.aiAbort = null;
    els.btnAiCancel.classList.add('hidden');
    updateAiButtons();
  }
}

// ---------------------------------------------------------------- Eventos de IA

els.aiSelect.addEventListener('change', () => {
  try {
    localStorage.setItem('transcriptall.ai-model', els.aiSelect.value);
  } catch {
    /* localStorage indisponível */
  }
  updateAiPanel();
});

els.btnAiSaveKey.addEventListener('click', () => {
  saveAiKey().catch((e) => toast(e?.message ?? String(e), 'error'));
});
els.aiKey.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveAiKey().catch(() => {});
  }
});

for (const button of els.aiTaskButtons) {
  button.addEventListener('click', () => {
    runAiTask(button.dataset.aiTask).catch((e) => toast(e?.message ?? String(e), 'error'));
  });
}
els.btnAiRun.addEventListener('click', () => {
  runAiTask('custom').catch((e) => toast(e?.message ?? String(e), 'error'));
});
els.btnAiCancel.addEventListener('click', () => state.aiAbort?.abort());
els.btnAiClose.addEventListener('click', () => els.aiResult.classList.add('hidden'));
els.btnAiCopy.addEventListener('click', async () => {
  const text = els.aiResultBody.textContent;
  if (!text) {
    toast('Nada para copiar ainda.', 'info', 2500);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Resultado copiado para a área de transferência.', 'ok', 3000);
  } catch {
    if (await copyViaTextarea(text)) {
      toast('Resultado copiado para a área de transferência.', 'ok', 3000);
    } else {
      toast('Não foi possível copiar automaticamente.', 'error');
    }
  }
});

// ------------------------------------------------- Eventos da gravação de vídeo

els.recordToggle.addEventListener('change', () => {
  try {
    localStorage.setItem('transcriptall.record-video', els.recordToggle.checked ? '1' : '0');
  } catch {
    /* localStorage indisponível */
  }
});

els.recordFormat.addEventListener('change', () => {
  try {
    localStorage.setItem('transcriptall.video-format', els.recordFormat.value);
  } catch {
    /* localStorage indisponível */
  }
  updateRecordHint();
});

// ------------------------------------------------- Barra lateral (comandos)

function closeRailMenus() {
  for (const menu of document.querySelectorAll('.rail-menu')) menu.classList.add('hidden');
  for (const item of document.querySelectorAll('.rail-item[aria-expanded]')) {
    item.setAttribute('aria-expanded', 'false');
  }
}

function toggleRailMenu(item) {
  const menu = document.getElementById(item.getAttribute('aria-controls'));
  if (!menu) return;
  const willOpen = menu.classList.contains('hidden');
  closeRailMenus();
  if (willOpen) {
    menu.classList.remove('hidden');
    item.setAttribute('aria-expanded', 'true');
  }
}

function flash(el) {
  if (!el) return;
  el.classList.remove('flash');
  void el.offsetWidth; // reinicia a animação se já estiver rodando
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1800);
}

function goToStep(sectionId, flashTarget) {
  const section = document.getElementById(sectionId);
  if (!section) return;
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  flash(flashTarget || section);
}

for (const item of els.railItems) {
  item.addEventListener('click', () => {
    const target = item.dataset.rail;
    if (target === 'record' || target === 'insights') {
      toggleRailMenu(item);
      return;
    }
    closeRailMenus();
    if (target === 'transcribe') goToStep('step-transcribe');
    else if (target === 'settings') openSettings();
    else if (target === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

document.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;

  // Ações dos menus da barra lateral
  const action = target.closest('[data-rail-action]');
  if (action) {
    closeRailMenus();
    if (action.dataset.railAction === 'record-video') {
      if (!els.recordToggle.checked) {
        els.recordToggle.checked = true;
        els.recordToggle.dispatchEvent(new Event('change'));
      }
      goToStep('step-transcribe', $('record-box'));
      toast('Gravação de vídeo ativada — começa junto com a transcrição.', 'info', 3500);
    } else if (action.dataset.railAction === 'record-file') {
      goToStep('step-transcribe');
      els.btnFile.click();
    }
    return;
  }

  // Tarefa de IA acionada pela barra lateral: fecha o menu e vai ao passo 4
  if (target.closest('.rail [data-ai-task]')) {
    closeRailMenus();
    goToStep('step-ai');
    return;
  }

  // Clique fora fecha os menus abertos
  if (!target.closest('.rail-group')) closeRailMenus();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeRailMenus();
});

// Destaque do item ativo conforme a seção visível na rolagem
const RAIL_SECTIONS = [
  ['step-source', 'transcribe'],
  ['step-model', 'transcribe'],
  ['step-transcribe', 'transcribe'],
  ['step-ai', 'insights'],
];
const railSpy = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const rail = RAIL_SECTIONS.find(([id]) => id === entry.target.id)?.[1];
      if (!rail) continue;
      for (const item of els.railItems) {
        item.classList.toggle('active', item.dataset.rail === rail);
      }
    }
  },
  { rootMargin: '-25% 0px -55% 0px' }
);
for (const [id] of RAIL_SECTIONS) {
  const el = document.getElementById(id);
  if (el) railSpy.observe(el);
}

// ------------------------------------------------- Configurações gerais

function syncSettingsFromMain() {
  els.setLang.value = els.langSelect.value;
  els.setRecordToggle.checked = els.recordToggle.checked;
  // Copia as opções de formato testadas no navegador (inclui as desabilitadas)
  els.setRecordFormat.innerHTML = els.recordFormat.innerHTML;
  els.setRecordFormat.value = els.recordFormat.value;
}

function openSettings() {
  syncSettingsFromMain();
  if (typeof els.settingsDialog.showModal === 'function') {
    els.settingsDialog.showModal();
  } else {
    els.settingsDialog.setAttribute('open', '');
  }
}

function closeSettings() {
  if (typeof els.settingsDialog.close === 'function') els.settingsDialog.close();
  else els.settingsDialog.removeAttribute('open');
}

els.setLang.addEventListener('change', () => {
  els.langSelect.value = els.setLang.value;
  els.langSelect.dispatchEvent(new Event('change'));
});

els.setRecordToggle.addEventListener('change', () => {
  els.recordToggle.checked = els.setRecordToggle.checked;
  els.recordToggle.dispatchEvent(new Event('change'));
});

els.setRecordFormat.addEventListener('change', () => {
  if (!els.setRecordFormat.value) return;
  els.recordFormat.value = els.setRecordFormat.value;
  els.recordFormat.dispatchEvent(new Event('change'));
});

$('btn-settings-close').addEventListener('click', closeSettings);
$('btn-settings-done').addEventListener('click', closeSettings);
// Clique no fundo (fora do conteúdo) fecha o dialog
els.settingsDialog.addEventListener('click', (event) => {
  if (event.target === els.settingsDialog) closeSettings();
});

els.btnClearData.addEventListener('click', () => {
  const ok = confirm(
    'Apagar todas as chaves de API e preferências salvas neste navegador? ' +
      'Você precisará informar as chaves de novo para usar o Gemini ou as IAs de resumo.'
  );
  if (!ok) return;
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('transcriptall.')) localStorage.removeItem(key);
    }
  } catch {
    /* localStorage indisponível */
  }
  toast('Chaves e preferências apagadas. Recarregando…', 'ok', 2500);
  setTimeout(() => location.reload(), 900);
});

async function loadAppVersion() {
  // Extensão (chrome-extension://…/index.html) e pacote dist/extension têm o
  // manifest.json na raiz; o app web servido pela raiz do repo tem em extension/.
  const inExtensionPackage =
    location.protocol === 'chrome-extension:' || location.pathname.includes('extension');
  const paths = inExtensionPackage
    ? ['./manifest.json', './extension/manifest.json']
    : ['./extension/manifest.json', './manifest.json'];
  for (const path of paths) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      if (data.version) {
        els.setVersion.textContent = data.version;
        return;
      }
    } catch {
      /* tenta o próximo caminho */
    }
  }
  els.setVersion.textContent = '—';
}

// ---------------------------------------------------------------- Inicialização

function init() {
  if (location.protocol === 'file:') {
    els.fileBanner.classList.remove('hidden');
  }

  // Restaura a última escolha de modelo.
  let restored = false;
  try {
    const saved = localStorage.getItem('transcriptall.model');
    if (saved && Array.from(els.modelSelect.options).some((o) => o.value === saved)) {
      els.modelSelect.value = saved;
      restored = true;
    }
  } catch {
    /* localStorage indisponível */
  }

  // Primeira vez com uma chave do Gemini salva: usa o Live 1 como padrão
  // (sem cota diária de requisições). Sem chave, mantém o Whisper local.
  if (!restored && /^AIza/.test(getStoredKey())) {
    els.modelSelect.value = 'gemini-transcribe-live-1';
  }

  // Restaura o idioma preferido (configurações gerais)
  try {
    const savedLang = localStorage.getItem('transcriptall.lang');
    if (savedLang && Array.from(els.langSelect.options).some((o) => o.value === savedLang)) {
      els.langSelect.value = savedLang;
    }
  } catch {
    /* localStorage indisponível */
  }

  transcript.model = exportModelName(els.modelSelect.value);
  transcript.language = els.langSelect.value;
  transcriber.language = els.langSelect.value;

  updateGeminiPanel();
  updateDevicePill();
  updateStats();

  // Passo 3: formatos de gravação de vídeo (testados no navegador)
  initRecordFormats();

  // Passo 4: catálogo de IAs para resumos/análises
  initAiSelect();
  updateAiPanel();

  // Configurações gerais: versão exibida no modal
  loadAppVersion();

  const initial = els.modelSelect.value;
  if (isGeminiModel(initial)) {
    if (getStoredKey()) {
      startLoad(initial).catch(() => {});
    } else {
      setModelStatus('need-key');
    }
  } else {
    setModelStatus('downloading', { percent: null });
    // Carrega o modelo Whisper padrão em segundo plano
    startLoad(initial).catch(() => {});
  }

  // Pré-deteção da GPU para o status no topo
  if (!navigator.gpu) updateDevicePill();
}

init();

// Handle de depuração (console do navegador / testes)
window.__TranscriptAll = { segmenter, transcriber, transcript, state };
