/**
 * TranscriptAll — Armazenamento e exportação das transcrições.
 *
 * Cada trecho: { id, t0, t1, text, ms } (t0/t1 em segundos).
 * Formatos: TXT (com horários), SRT, VTT e JSON.
 */

export class Transcript {
  constructor() {
    /** @type {{id:number,t0:number,t1:number,text:string,ms:number}[]} */
    this.segments = [];
    this.model = null;
    this.language = null;
  }

  get count() {
    return this.segments.length;
  }

  get chars() {
    return this.segments.reduce((n, s) => n + s.text.length, 0);
  }

  add(segment) {
    this.segments.push(segment);
  }

  clear() {
    this.segments = [];
  }

  toTXT() {
    return this.segments
      .map((s) => `[${formatClock(s.t0)}] ${s.text}`)
      .join('\n');
  }

  toSRT() {
    return this.segments
      .map((s, i) => {
        const n = String(i + 1).padStart(2, '0');
        return `${n}\n${formatSrtTime(s.t0)} --> ${formatSrtTime(Math.max(s.t1, s.t0 + 0.5))}\n${s.text}\n`;
      })
      .join('\n');
  }

  toVTT() {
    const body = this.segments
      .map(
        (s) =>
          `${formatVttTime(s.t0)} --> ${formatVttTime(Math.max(s.t1, s.t0 + 0.5))}\n${s.text}`,
      )
      .join('\n\n');
    return `WEBVTT\n\n${body}\n`;
  }

  toJSON() {
    return JSON.stringify(
      {
        app: 'TranscriptAll',
        exportedAt: new Date().toISOString(),
        model: this.model,
        language: this.language,
        segments: this.segments.map((s) => ({
          start: round2(s.t0),
          end: round2(s.t1),
          startLabel: formatClock(s.t0),
          endLabel: formatClock(s.t1),
          text: s.text,
          latencyMs: s.ms,
        })),
      },
      null,
      2,
    );
  }

  /** Texto puro (para o botão "Copiar"). */
  toPlainText() {
    return this.segments.map((s) => s.text).join(' ');
  }
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/** 00:00 / 1:23:45 */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 00:00:03,500 (SRT) */
function formatSrtTime(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  return `${pad(h)}:${pad(m)}:${pad(s)},${String(rest).padStart(3, '0')}`;
}

/** 00:00:03.500 (VTT) */
function formatVttTime(seconds) {
  return formatSrtTime(seconds).replace(',', '.');
}

function pad(n) {
  return String(n).padStart(2, '0');
}
