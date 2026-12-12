/**
 * TranscriptAll — Decodificador MP4/M4A via WebCodecs (plano B).
 *
 * Usado quando decodeAudioData recusa um arquivo .m4a/.mp4 (por exemplo,
 * HE-AAC ou outras variações que o decodificador rápido não aceita).
 * Separa a trilha de áudio do contêiner ISO-BMFF e decodifica os frames com
 * o AudioDecoder do navegador (AAC-LC, HE-AAC, ALAC quando suportados).
 *
 * Retorna { pcm: Float32Array mono, sampleRate: number } ou lança Error.
 */

const MSG_SEM_WEBCODECS = 'WebCodecs (AudioDecoder) indisponível neste navegador.';
const MSG_SEM_TRILHA = 'O arquivo não contém uma trilha de áudio compatível.';
const MSG_CODEC = 'O codec de áudio deste arquivo não é suportado pelo navegador.';

/** Verifica se os bytes parecem um contêiner ISO-BMFF (mp4/m4a/3gp…). */
export function looksLikeIsoBmff(bytes) {
  if (bytes.length < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  for (let step = 0; step < 16 && p + 8 <= bytes.length; step++) {
    let size = view.getUint32(p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    if (type === 'ftyp' || type === 'moov' || type === 'styp') return true;
    if (size === 1) {
      if (p + 16 > bytes.length) return false;
      size = view.getUint32(p + 8) * 2 ** 32 + view.getUint32(p + 12);
      if (size < 16) return false;
      p += size;
    } else if (size === 0) {
      if (type === 'wide') {
        p += 8; // placeholder antigo do QuickTime
        continue;
      }
      return false;
    } else {
      if (size < 8) return false;
      p += size;
    }
  }
  return false;
}

// --------------------------------------------------------------- Caixas MP4

function typeAt(bytes, p) {
  return String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
}

/** Lista as caixas dentro de [start, end). */
function boxes(bytes, start, end) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = view.getUint32(p);
    const type = typeAt(bytes, p + 4);
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      const hi = view.getUint32(p + 8);
      const lo = view.getUint32(p + 12);
      size = hi * 2 ** 32 + lo;
      header = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < header || p + size > end) break;
    out.push({ type, abs: p, start: p + header, end: p + size });
    p += size;
  }
  return out;
}

function findBox(bytes, start, end, type) {
  return boxes(bytes, start, end).find((b) => b.type === type) ?? null;
}

function u16(bytes, p) {
  return (bytes[p] << 8) | bytes[p + 1];
}
function u32(bytes, p) {
  return ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
}
function u64(bytes, p) {
  return u32(bytes, p) * 2 ** 32 + u32(bytes, p + 4);
}

// -------------------------------------------------------- Descritores ESDS

function readDescLen(bytes, p) {
  let len = 0;
  for (let i = 0; i < 4; i++) {
    const b = bytes[p++];
    len = (len << 7) | (b & 0x7f);
    if (!(b & 0x80)) break;
  }
  return [len, p];
}

/** Extrai { oti, asc } (objectTypeIndication + DecoderSpecificInfo) de um esds. */
function parseEsds(bytes, start, end) {
  let p = start + 4; // version + flags
  let oti = 0;
  let asc = null;
  let guard = 0;
  while (p < end && guard++ < 32) {
    const tag = bytes[p++];
    const [len, afterLen] = readDescLen(bytes, p);
    const bodyStart = afterLen;
    const bodyEnd = Math.min(end, bodyStart + len);
    p = bodyEnd;

    if (tag === 0x03) {
      // ES_Descriptor: ES_ID (2) + flags (1) [+ back-ref/URL/OCR]
      const flags = bytes[bodyStart + 2];
      let q = bodyStart + 3;
      if (flags & 0x80) q += 2; // ES_ID back reference
      if (flags & 0x40) q += 1 + bytes[q]; // URL
      if (flags & 0x20) q += 2; // OCR
      // percorre os descritores filhos
      let c = q;
      while (c < bodyEnd) {
        const ctag = bytes[c++];
        const [clen, cafter] = readDescLen(bytes, c);
        if (ctag === 0x04) {
          // DecoderConfigDescriptor
          oti = bytes[cafter];
          let d = cafter + 13; // oti + streamType + bufferSizeDB + maxBitrate + avgBitrate
          while (d < cafter + clen) {
            const dtag = bytes[d++];
            const [dlen, dafter] = readDescLen(bytes, d);
            if (dtag === 0x05) {
              asc = bytes.subarray(dafter, Math.min(dafter + dlen, bytes.length));
              break;
            }
            d = dafter + dlen;
          }
        }
        c = cafter + clen;
      }
    } else if (tag === 0x05 && !asc) {
      asc = bytes.subarray(bodyStart, bodyEnd);
    }
  }
  return { oti, asc };
}

// -------------------------------------------------------------- Trilha áudio

/**
 * Localiza a primeira trilha de áudio e devolve a tabela de samples.
 * @returns {{channels: number, sampleRate: number, codec: string,
 *            description: Uint8Array|null,
 *            samples: Array<{offset: number, size: number, timeUs: number}>}}
 */
function parseAudioTrack(bytes) {
  const root = boxes(bytes, 0, bytes.length);
  const moov = root.find((b) => b.type === 'moov');
  if (!moov) throw new Error('moov ausente (arquivo incompleto?).');

  let mdia = null;
  let trakBox = null;
  for (const trak of boxes(bytes, moov.start, moov.end)) {
    if (trak.type !== 'trak') continue;
    const h = findBox(bytes, trak.start, trak.end, 'mdia');
    if (!h) continue;
    const hdlr = findBox(bytes, h.start, h.end, 'hdlr');
    if (hdlr && typeAt(bytes, hdlr.start + 8) === 'soun') {
      mdia = h;
      trakBox = trak;
      break;
    }
  }
  if (!mdia) throw new Error(MSG_SEM_TRILHA);

  // mdhd → timescale (base de tempo da mídia)
  const mdhd = findBox(bytes, mdia.start, mdia.end, 'mdhd');
  if (!mdhd) throw new Error('mdhd ausente.');
  const mdhdVer = bytes[mdhd.start];
  const timescale = u32(bytes, mdhd.start + (mdhdVer === 1 ? 20 : 12));

  const minf = findBox(bytes, mdia.start, mdia.end, 'minf');
  const stbl = minf && findBox(bytes, minf.start, minf.end, 'stbl');
  if (!stbl) throw new Error('stbl ausente.');
  const sb = { start: stbl.start, end: stbl.end };

  const stsd = findBox(bytes, sb.start, sb.end, 'stsd');
  if (!stsd) throw new Error('stsd ausente.');
  const entry = boxes(bytes, stsd.start + 8, stsd.end)[0];
  if (!entry) throw new Error('Amostra de codec ausente.');
  const format = entry.type;
  const channels = u16(bytes, entry.start + 16);
  const stsdRate = u32(bytes, entry.start + 24) >>> 16 || u32(bytes, entry.start + 24);

  // Codec + descrição (esds para AAC; caixa alac para ALAC)
  let codec = null;
  let description = null;
  if (format === 'mp4a') {
    let esds = findBox(bytes, entry.start + 28, entry.end, 'esds');
    if (!esds) {
      // Estilo QuickTime antigo: esds dentro de uma caixa 'wave'
      const wave = findBox(bytes, entry.start + 28, entry.end, 'wave');
      if (wave) esds = findBox(bytes, wave.start, wave.end, 'esds');
    }
    if (!esds) throw new Error('esds ausente.');
    const { oti, asc } = parseEsds(bytes, esds.start, esds.end);
    if (oti === 0x40 && asc && asc.length > 0) {
      codec = `mp4a.40.${asc[0] >> 3}`; // AudioObjectType do ASC
    } else if (oti === 0x66 || oti === 0x67 || oti === 0x68) {
      codec = `mp4a.${oti.toString(16)}`; // MPEG-2 AAC
    } else {
      throw new Error(`${MSG_CODEC} (oti=0x${oti.toString(16)})`);
    }
    description = asc;
  } else if (format === 'alac') {
    codec = 'alac';
    const cfg = findBox(bytes, entry.start + 28, entry.end, 'alac');
    if (cfg) description = bytes.slice(cfg.start, cfg.end);
  } else {
    throw new Error(`${MSG_CODEC} (formato=${format})`);
  }

  // Para áudio o timescale costuma ser a taxa de amostragem real; usa-o quando
  // plausível, senão o valor declarado no stsd.
  const sampleRate = timescale >= 8000 && timescale <= 192000 ? timescale : stsdRate;

  // Samples: MP4 fragmentado (fMP4, comum em gravações do navegador) guarda-os
  // nas caixas moof/traf/trun; o formato clássico usa as tabelas do stbl.
  const moofs = root.filter((b) => b.type === 'moof');
  const samples =
    moofs.length > 0
      ? collectFragmentSamples(bytes, moofs, trakBox, timescale)
      : collectTableSamples(bytes, sb, timescale);
  if (samples.length === 0) throw new Error('Nenhum sample de áudio encontrado.');

  return { channels, sampleRate, codec, description, samples };
}

/** Samples em MP4 fragmentado (fMP4): moof → traf → tfhd/tfdt/trun. */
function collectFragmentSamples(bytes, moofs, trakBox, timescale) {
  const tkhd = trakBox && findBox(bytes, trakBox.start, trakBox.end, 'tkhd');
  if (!tkhd) throw new Error('tkhd ausente.');
  const trackId = u32(bytes, tkhd.start + (bytes[tkhd.start] === 1 ? 20 : 12));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = [];
  let nextTime = 0; // continua o fragmento anterior quando não há tfdt

  for (const moof of moofs) {
    for (const traf of boxes(bytes, moof.start, moof.end)) {
      if (traf.type !== 'traf') continue;
      const tfhd = findBox(bytes, traf.start, traf.end, 'tfhd');
      if (!tfhd || u32(bytes, tfhd.start + 4) !== trackId) continue;
      const tfFlags =
        (bytes[tfhd.start + 1] << 16) | (bytes[tfhd.start + 2] << 8) | bytes[tfhd.start + 3];

      // Base para os offsets de dados (ISO 14496-12, tfhd)
      let base;
      let q = tfhd.start + 8; // version/flags + track_ID
      if (tfFlags & 0x000001) {
        base = u64(bytes, q);
        q += 8;
      } else if (tfFlags & 0x020000) {
        base = moof.abs; // default-base-is-moof
      } else {
        base = moof.end;
      }
      if (tfFlags & 0x000002) q += 4; // sample-description-index
      let defDuration = 0;
      if (tfFlags & 0x000008) {
        defDuration = u32(bytes, q);
        q += 4;
      }
      let defSize = 0;
      if (tfFlags & 0x000010) {
        defSize = u32(bytes, q);
        q += 4;
      }
      if (tfFlags & 0x000020) q += 4; // default-sample-flags

      const tfdt = findBox(bytes, traf.start, traf.end, 'tfdt');
      let time = nextTime;
      if (tfdt) {
        time = bytes[tfdt.start] === 1 ? u64(bytes, tfdt.start + 4) : u32(bytes, tfdt.start + 4);
      }

      for (const trun of boxes(bytes, traf.start, traf.end)) {
        if (trun.type !== 'trun') continue;
        const trFlags =
          (bytes[trun.start + 1] << 16) | (bytes[trun.start + 2] << 8) | bytes[trun.start + 3];
        const sampleCount = u32(bytes, trun.start + 4);
        if (sampleCount > 20e6) continue;
        let p = trun.start + 8; // version/flags + sample_count
        let start = base;
        if (trFlags & 0x000001) {
          start = base + view.getInt32(p); // data_offset é assinado
          p += 4;
        }
        if (trFlags & 0x000004) p += 4; // first-sample-flags

        let off = start;
        for (let i = 0; i < sampleCount; i++) {
          if (p + 4 > trun.end) break;
          let duration = defDuration;
          if (trFlags & 0x000100) {
            duration = u32(bytes, p);
            p += 4;
          }
          let size = defSize;
          if (trFlags & 0x000200) {
            size = u32(bytes, p);
            p += 4;
          }
          if (trFlags & 0x000400) p += 4; // sample-flags
          if (trFlags & 0x000800) p += 4; // composition-time-offset
          samples.push({ offset: off, size, timeUs: Math.round((time / timescale) * 1e6) });
          off += size;
          time += duration;
        }
        nextTime = time;
      }
    }
  }
  return samples;
}

/** Samples em MP4 clássico: stsz (tamanhos) + stsc + stco/co64 + stts (tempos). */
function collectTableSamples(bytes, sb, timescale) {
  const stsz = findBox(bytes, sb.start, sb.end, 'stsz');
  const stsc = findBox(bytes, sb.start, sb.end, 'stsc');
  const stco = findBox(bytes, sb.start, sb.end, 'stco') ?? findBox(bytes, sb.start, sb.end, 'co64');
  const stts = findBox(bytes, sb.start, sb.end, 'stts');
  if (!stsz || !stsc || !stco || !stts) throw new Error('Tabela de samples incompleta.');

  // stsz: version/flags (4) + sample_size (4) + sample_count (4) + entradas
  const fixedSize = u32(bytes, stsz.start + 4);
  const count = u32(bytes, stsz.start + 8);
  if (count > 100e6 || (fixedSize === 0 && stsz.start + 12 + count * 4 > stsz.end)) {
    throw new Error('Tabela de tamanhos de sample inválida.');
  }
  const sizes = new Uint32Array(count);
  if (fixedSize > 0) {
    sizes.fill(fixedSize);
  } else {
    for (let i = 0; i < count; i++) sizes[i] = u32(bytes, stsz.start + 12 + i * 4);
  }

  const is64 = stco.type === 'co64';
  const chunkCount = u32(bytes, stco.start + 4);
  const chunkOffsets = new Array(chunkCount);
  for (let i = 0; i < chunkCount; i++) {
    chunkOffsets[i] = is64 ? u64(bytes, stco.start + 8 + i * 8) : u32(bytes, stco.start + 8 + i * 4);
  }

  const scCount = u32(bytes, stsc.start + 4);
  const runs = [];
  for (let i = 0; i < scCount; i++) {
    runs.push({
      first: u32(bytes, stsc.start + 8 + i * 12), // 1-based
      per: u32(bytes, stsc.start + 12 + i * 12),
    });
  }

  // Monta (offset, tamanho) de cada sample na ordem dos chunks
  const parts = [];
  let si = 0;
  for (let c = 0; c < chunkCount && si < count; c++) {
    let per = runs[0]?.per ?? 1;
    for (let r = 0; r < runs.length; r++) {
      if (runs[r].first <= c + 1) per = runs[r].per;
      else break;
    }
    let off = chunkOffsets[c];
    for (let k = 0; k < per && si < count; k++, si++) {
      parts.push({ offset: off, size: sizes[si] });
      off += sizes[si];
    }
  }

  // Tempos de decodificação (stts), convertidos para microssegundos
  const times = new Float64Array(parts.length);
  const ttCount = u32(bytes, stts.start + 4);
  let idx = 0;
  let t = 0;
  let lastDelta = 0;
  for (let i = 0; i < ttCount && idx < parts.length; i++) {
    const cnum = u32(bytes, stts.start + 8 + i * 8);
    const delta = u32(bytes, stts.start + 12 + i * 8);
    for (let k = 0; k < cnum && idx < parts.length; k++, idx++) {
      times[idx] = t;
      t += delta;
    }
    lastDelta = delta;
  }
  for (; idx < parts.length; idx++) times[idx] = times[idx - 1] + lastDelta;

  return parts.map((p, i) => ({
    offset: p.offset,
    size: p.size,
    timeUs: Math.round((times[i] / timescale) * 1e6),
  }));
}

// ------------------------------------------------------------- WebCodecs

function copyChannel(ad, plane) {
  const n = ad.numberOfFrames;
  const dst = new Float32Array(n);
  // Pede f32-planar direto (funciona se o decoder já entrega nesse formato
  // ou se o navegador converte); se recusar, lê no formato nativo abaixo.
  try {
    ad.copyTo(dst, { planeIndex: plane, format: 'f32-planar' });
    return dst;
  } catch {
    /* tenta pelo formato nativo */
  }
  const fmt = ad.format;
  if (fmt === 'f32') {
    const all = new Float32Array(n * ad.numberOfChannels);
    ad.copyTo(all, { format: 'f32' });
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = all[i * ad.numberOfChannels + plane];
    return out;
  }
  if (fmt === 's16-planar' || fmt === 's16') {
    const planar = fmt === 's16-planar';
    const buf = new Int16Array(planar ? n : n * ad.numberOfChannels);
    ad.copyTo(buf, { ...(planar ? { planeIndex: plane } : {}), format: fmt });
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = (planar ? buf[i] : buf[i * ad.numberOfChannels + plane]) / 32768;
    }
    return out;
  }
  if (fmt === 'u8-planar' || fmt === 'u8') {
    const planar = fmt === 'u8-planar';
    const buf = new Uint8Array(planar ? n : n * ad.numberOfChannels);
    ad.copyTo(buf, { ...(planar ? { planeIndex: plane } : {}), format: fmt });
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = ((planar ? buf[i] : buf[i * ad.numberOfChannels + plane]) - 128) / 128;
    }
    return out;
  }
  throw new Error(`Formato de saída do decoder não suportado (${fmt}).`);
}

/**
 * Demuxa MP4/M4A e decodifica o áudio com WebCodecs.
 * @param {Uint8Array} bytes
 * @returns {Promise<{pcm: Float32Array, sampleRate: number}>}
 */
export async function decodeIsoBmff(bytes) {
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') {
    throw new Error(MSG_SEM_WEBCODECS);
  }

  const track = parseAudioTrack(bytes);
  const config = {
    codec: track.codec,
    sampleRate: track.sampleRate,
    numberOfChannels: track.channels,
  };
  if (track.description) config.description = track.description;

  const support = await AudioDecoder.isConfigSupported(config).catch(() => null);
  if (!support?.supported) {
    throw new Error(`${MSG_CODEC} (${track.codec})`);
  }

  // ---------- Saída: mixdown incremental em um buffer que cresce ----------
  // Em vez de acumular todos os AudioData (pesado para reuniões longas),
  // cada bloco decodificado é somado direto no PCM final e liberado.
  let pcm = new Float32Array(0);
  let wroteTo = 0;
  let outRate = track.sampleRate;
  let takeError = null;

  const ensure = (need) => {
    if (need <= pcm.length) return;
    let cap = Math.max(pcm.length, 1 << 20);
    while (cap < need) cap *= 2;
    const bigger = new Float32Array(cap);
    bigger.set(pcm.subarray(0, wroteTo));
    pcm = bigger;
  };

  const take = (ad) => {
    try {
      const raw0 = Math.round((ad.timestamp * 1e-6) * ad.sampleRate);
      const frame0 = raw0 > 0 ? raw0 : 0;
      const skip = raw0 < 0 ? -raw0 : 0; // descarta priming com timestamp negativo
      const n = ad.numberOfFrames - skip;
      if (n <= 0) return;
      ensure(frame0 + n);
      outRate = ad.sampleRate;
      const inv = 1 / ad.numberOfChannels;
      for (let c = 0; c < ad.numberOfChannels; c++) {
        const plane = copyChannel(ad, c);
        const src = skip > 0 ? plane.subarray(skip) : plane;
        const m = Math.min(src.length, n);
        for (let i = 0; i < m; i++) pcm[frame0 + i] += src[i] * inv;
      }
      if (frame0 + n > wroteTo) wroteTo = frame0 + n;
    } catch (e) {
      takeError = e;
    } finally {
      ad.close?.();
    }
  };

  let fatal = null;
  const decoder = new AudioDecoder({
    output: (ad) => take(ad),
    error: (e) => {
      fatal = e;
    },
  });

  try {
    decoder.configure(config);
    // O nome do método varia entre versões do navegador:
    // `encode` (WebCodecs clássico) ou `decode` (implementações atuais).
    const feed =
      typeof decoder.encode === 'function'
        ? decoder.encode.bind(decoder)
        : decoder.decode.bind(decoder);

    const drain = () =>
      new Promise((res) => {
        const on = () => {
          if (decoder.decodeQueueSize <= 4) {
            decoder.removeEventListener('dequeue', on);
            res();
          }
        };
        decoder.addEventListener('dequeue', on);
        setTimeout(() => {
          decoder.removeEventListener('dequeue', on);
          res();
        }, 3000);
      });

    for (const s of track.samples) {
      if (fatal) throw fatal;
      if (decoder.decodeQueueSize > 32) await drain();
      const chunk = new EncodedAudioChunk({
        type: 'key',
        timestamp: s.timeUs,
        data: bytes.subarray(s.offset, s.offset + s.size),
      });
      feed(chunk);
      chunk.close?.();
    }
    await decoder.flush();
  } finally {
    try {
      if (decoder.state !== 'closed') decoder.close();
    } catch {
      /* já fechado pelo navegador */
    }
  }

  if (fatal) throw fatal;
  if (takeError) throw takeError;
  if (wroteTo === 0) throw new Error('O decoder não produziu áudio.');

  return { pcm: pcm.slice(0, wroteTo), sampleRate: outRate };
}
