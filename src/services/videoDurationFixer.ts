/**
 * Repairs missing or zero duration metadata inside WebM (EBML) and fragmented MP4 (fMP4)
 * blobs produced by Chromium/Android WebView MediaRecorder so Gallery, Facebook, and
 * HTML5 <video> players report the real duration immediately.
 */

const WEBM_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];
const EBML_SEGMENT_ID = 0x18538067;
const EBML_SEEK_HEAD_ID = 0x114d9b74;
const EBML_SEEK_ID = 0x4dbb;
const EBML_SEEK_POS_ID = 0x53ac;
const EBML_INFO_ID = 0x1549a966;
const EBML_TIMECODE_SCALE_ID = 0x2ad7b1;
const EBML_DURATION_ID = 0x4489;
const EBML_CLUSTER_ID = 0x1f43b675;
const EBML_TIMECODE_ID = 0xe7;
const EBML_SIMPLE_BLOCK_ID = 0xa3;
const EBML_BLOCK_GROUP_ID = 0xa0;
const EBML_BLOCK_ID = 0xa1;

const UNKNOWN_VINT_8 = new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

interface VintReadResult {
  value: number;
  length: number;
  unknown: boolean;
}

function readVintId(bytes: Uint8Array, offset: number): { id: number; length: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let length = 1;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || offset + length > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < length; i += 1) {
    id = id * 256 + bytes[offset + i];
  }
  return { id, length };
}

function readVintSize(bytes: Uint8Array, offset: number): VintReadResult | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > bytes.length) return null;
  const firstValue = first & (mask - 1);
  let value = firstValue;
  let allOnes = firstValue === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const b = bytes[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, length, unknown: allOnes };
}

function encodeVintSize8(size: number): Uint8Array {
  const out = new Uint8Array(8);
  let remaining = Math.max(0, Math.floor(size));
  for (let i = 7; i >= 1; i -= 1) {
    out[i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
  out[0] = 0x01 | (remaining & 0x7f);
  return out;
}

function readUintBE(bytes: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length && offset + i < bytes.length; i += 1) {
    value = value * 256 + bytes[offset + i];
  }
  return value;
}

function writeUintBE(bytes: Uint8Array, offset: number, length: number, value: number): void {
  let remaining = Math.max(0, Math.floor(value));
  for (let i = length - 1; i >= 0; i -= 1) {
    bytes[offset + i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
}

function readInt16BE(bytes: Uint8Array, offset: number): number {
  const raw = (bytes[offset] << 8) | bytes[offset + 1];
  return raw >= 0x8000 ? raw - 0x10000 : raw;
}

function readFloatBE(bytes: Uint8Array, offset: number, length: number): number {
  if (offset + length > bytes.length) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
  if (length === 4) return view.getFloat32(0, false);
  if (length === 8) return view.getFloat64(0, false);
  return 0;
}

function writeFloat64BE(bytes: Uint8Array, offset: number, value: number): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  view.setFloat64(0, value, false);
}

function matchesWebmMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 32) return false;
  for (let i = 0; i < WEBM_MAGIC.length; i += 1) {
    if (bytes[i] !== WEBM_MAGIC[i]) return false;
  }
  return true;
}

function estimateWebmMaxTimestampUnits(
  bytes: Uint8Array,
  segmentDataStart: number,
  segmentEnd: number,
): number {
  let cursor = segmentDataStart;
  let maxTimeUnits = 0;

  while (cursor < segmentEnd - 2) {
    const idInfo = readVintId(bytes, cursor);
    if (!idInfo) break;
    const sizeInfo = readVintSize(bytes, cursor + idInfo.length);
    if (!sizeInfo) break;
    const dataStart = cursor + idInfo.length + sizeInfo.length;
    const elemEnd = sizeInfo.unknown
      ? segmentEnd
      : Math.min(segmentEnd, dataStart + sizeInfo.value);

    if (idInfo.id === EBML_CLUSTER_ID) {
      let clusterTc = 0;
      let maxRelTc = 0;
      let cPos = dataStart;
      let safety = 0;
      while (cPos < elemEnd - 2 && safety < 20_000) {
        safety += 1;
        const cId = readVintId(bytes, cPos);
        if (!cId) break;
        const cSize = readVintSize(bytes, cPos + cId.length);
        if (!cSize || cSize.unknown) break;
        const cDataStart = cPos + cId.length + cSize.length;
        const cEnd = Math.min(elemEnd, cDataStart + cSize.value);
        if (cEnd <= cPos) break;

        if (cId.id === EBML_TIMECODE_ID && cSize.value >= 1 && cSize.value <= 8) {
          clusterTc = readUintBE(bytes, cDataStart, cSize.value);
        } else if (cId.id === EBML_SIMPLE_BLOCK_ID && cSize.value >= 4) {
          const trackVint = readVintSize(bytes, cDataStart);
          if (trackVint && cDataStart + trackVint.length + 2 <= cEnd) {
            const rel = readInt16BE(bytes, cDataStart + trackVint.length);
            if (rel > maxRelTc) maxRelTc = rel;
          }
        } else if (cId.id === EBML_BLOCK_GROUP_ID) {
          let bgPos = cDataStart;
          while (bgPos < cEnd - 2) {
            const bgId = readVintId(bytes, bgPos);
            if (!bgId) break;
            const bgSize = readVintSize(bytes, bgPos + bgId.length);
            if (!bgSize || bgSize.unknown) break;
            const bgDataStart = bgPos + bgId.length + bgSize.length;
            const bgEnd = Math.min(cEnd, bgDataStart + bgSize.value);
            if (bgId.id === EBML_BLOCK_ID && bgSize.value >= 4) {
              const trackVint = readVintSize(bytes, bgDataStart);
              if (trackVint && bgDataStart + trackVint.length + 2 <= bgEnd) {
                const rel = readInt16BE(bytes, bgDataStart + trackVint.length);
                if (rel > maxRelTc) maxRelTc = rel;
              }
            }
            if (bgEnd <= bgPos) break;
            bgPos = bgEnd;
          }
        }
        cPos = cEnd;
      }
      const clusterEndTc = clusterTc + maxRelTc;
      if (clusterEndTc > maxTimeUnits) {
        maxTimeUnits = clusterEndTc;
      }
    }

    if (sizeInfo.unknown || elemEnd <= cursor) break;
    cursor = elemEnd;
  }

  return maxTimeUnits;
}

function shiftSeekHeadOffsets(
  bytes: Uint8Array,
  segmentDataStart: number,
  seekHeadEnd: number,
  thresholdRelOffset: number,
  delta: number,
): void {
  if (delta <= 0) return;
  let pos = segmentDataStart;
  while (pos < seekHeadEnd - 2) {
    const idInfo = readVintId(bytes, pos);
    if (!idInfo) break;
    const sizeInfo = readVintSize(bytes, pos + idInfo.length);
    if (!sizeInfo || sizeInfo.unknown) break;
    const dataStart = pos + idInfo.length + sizeInfo.length;
    const elemEnd = Math.min(seekHeadEnd, dataStart + sizeInfo.value);
    if (idInfo.id === EBML_SEEK_HEAD_ID) {
      let shPos = dataStart;
      while (shPos < elemEnd - 2) {
        const sId = readVintId(bytes, shPos);
        if (!sId) break;
        const sSize = readVintSize(bytes, shPos + sId.length);
        if (!sSize || sSize.unknown) break;
        const sDataStart = shPos + sId.length + sSize.length;
        const sEnd = Math.min(elemEnd, sDataStart + sSize.value);
        if (sId.id === EBML_SEEK_ID) {
          let ePos = sDataStart;
          while (ePos < sEnd - 2) {
            const pId = readVintId(bytes, ePos);
            if (!pId) break;
            const pSize = readVintSize(bytes, ePos + pId.length);
            if (!pSize || pSize.unknown) break;
            const pDataStart = ePos + pId.length + pSize.length;
            const pEnd = Math.min(sEnd, pDataStart + pSize.value);
            if (pId.id === EBML_SEEK_POS_ID && pSize.value >= 1 && pSize.value <= 6) {
              const oldPos = readUintBE(bytes, pDataStart, pSize.value);
              if (oldPos >= thresholdRelOffset) {
                const maxFit = Math.pow(256, pSize.value) - 1;
                if (oldPos + delta <= maxFit) {
                  writeUintBE(bytes, pDataStart, pSize.value, oldPos + delta);
                }
              }
            }
            if (pEnd <= ePos) break;
            ePos = pEnd;
          }
        }
        if (sEnd <= shPos) break;
        shPos = sEnd;
      }
    }
    if (elemEnd <= pos) break;
    pos = elemEnd;
  }
}

export function patchWebmDurationBytes(
  source: Uint8Array,
  fallbackDurationSec: number,
): Uint8Array {
  if (!matchesWebmMagic(source)) return source;

  // Locate EBML header end -> Segment header
  const ebmlId = readVintId(source, 0);
  if (!ebmlId) return source;
  const ebmlSize = readVintSize(source, ebmlId.length);
  if (!ebmlSize || ebmlSize.unknown) return source;
  const segmentOffset = ebmlId.length + ebmlSize.length + ebmlSize.value;
  if (segmentOffset >= source.length - 4) return source;

  const segId = readVintId(source, segmentOffset);
  if (!segId || segId.id !== EBML_SEGMENT_ID) return source;
  const segSize = readVintSize(source, segmentOffset + segId.length);
  if (!segSize) return source;

  const segmentDataStart = segmentOffset + segId.length + segSize.length;
  const segmentEnd = segSize.unknown
    ? source.length
    : Math.min(source.length, segmentDataStart + segSize.value);

  // Find Info element inside Segment
  let cursor = segmentDataStart;
  let infoOffset = -1;
  let infoHeaderLen = 0;
  let infoDataStart = -1;
  let infoEnd = -1;
  let infoSizeUnknown = false;

  while (cursor < segmentEnd - 2) {
    const idInfo = readVintId(source, cursor);
    if (!idInfo) break;
    const sizeInfo = readVintSize(source, cursor + idInfo.length);
    if (!sizeInfo) break;
    const dataStart = cursor + idInfo.length + sizeInfo.length;
    const elemEnd = sizeInfo.unknown
      ? segmentEnd
      : Math.min(segmentEnd, dataStart + sizeInfo.value);

    if (idInfo.id === EBML_INFO_ID) {
      infoOffset = cursor;
      infoHeaderLen = idInfo.length + sizeInfo.length;
      infoDataStart = dataStart;
      infoEnd = elemEnd;
      infoSizeUnknown = sizeInfo.unknown;
      break;
    }
    if (sizeInfo.unknown || elemEnd <= cursor) break;
    cursor = elemEnd;
  }

  if (infoOffset < 0 || infoSizeUnknown || infoEnd <= infoDataStart) {
    return source;
  }

  // Parse TimecodeScale and existing Duration inside Info
  let timecodeScaleNs = 1_000_000;
  let durationDataOffset = -1;
  let durationLength = 0;
  let existingDuration = 0;

  let iPos = infoDataStart;
  while (iPos < infoEnd - 2) {
    const idInfo = readVintId(source, iPos);
    if (!idInfo) break;
    const sizeInfo = readVintSize(source, iPos + idInfo.length);
    if (!sizeInfo || sizeInfo.unknown) break;
    const dStart = iPos + idInfo.length + sizeInfo.length;
    const dEnd = Math.min(infoEnd, dStart + sizeInfo.value);

    if (idInfo.id === EBML_TIMECODE_SCALE_ID && sizeInfo.value >= 1 && sizeInfo.value <= 8) {
      const parsedScale = readUintBE(source, dStart, sizeInfo.value);
      if (parsedScale > 0) timecodeScaleNs = parsedScale;
    } else if (idInfo.id === EBML_DURATION_ID && (sizeInfo.value === 4 || sizeInfo.value === 8)) {
      durationDataOffset = dStart;
      durationLength = sizeInfo.value;
      existingDuration = readFloatBE(source, dStart, sizeInfo.value);
    }

    if (dEnd <= iPos) break;
    iPos = dEnd;
  }

  const maxTsUnits = estimateWebmMaxTimestampUnits(source, segmentDataStart, segmentEnd);
  const fallbackUnits =
    fallbackDurationSec > 0 ? (fallbackDurationSec * 1_000_000_000) / timecodeScaleNs : 0;
  const targetUnits = maxTsUnits > 0 ? Math.max(maxTsUnits, fallbackUnits * 0.85) : fallbackUnits;

  if (!Number.isFinite(targetUnits) || targetUnits <= 0) {
    return source;
  }

  // Already has a sensible duration and known Segment size
  if (durationDataOffset >= 0 && existingDuration > 0 && !segSize.unknown) {
    return source;
  }

  // Fast path: overwrite existing Duration element in place
  if (durationDataOffset >= 0 && (durationLength === 4 || durationLength === 8)) {
    const out = source.slice();
    const view = new DataView(out.buffer, out.byteOffset + durationDataOffset, durationLength);
    if (durationLength === 4) {
      view.setFloat32(0, targetUnits, false);
    } else {
      view.setFloat64(0, targetUnits, false);
    }
    if (segSize.unknown && segSize.length === UNKNOWN_VINT_8.length) {
      const encoded = encodeVintSize8(out.length - segmentDataStart);
      out.set(encoded, segmentOffset + segId.length);
    }
    return out;
  }

  // Build new Duration element: ID (0x4489) + 1-byte size (0x88 = 8) + float64 BE
  const durationElem = new Uint8Array(11);
  durationElem[0] = 0x44;
  durationElem[1] = 0x89;
  durationElem[2] = 0x88;
  writeFloat64BE(durationElem, 3, targetUnits);

  const infoPayloadLen = infoEnd - infoDataStart;
  const newInfoPayloadLen = infoPayloadLen + durationElem.length;
  const newInfoSizeEncoded = encodeVintSize8(newInfoPayloadLen);
  const newInfoHeaderLen = 4 + newInfoSizeEncoded.length; // Info ID is 4 bytes
  const oldInfoTotalLen = infoHeaderLen + infoPayloadLen;
  const newInfoTotalLen = newInfoHeaderLen + newInfoPayloadLen;
  const delta = newInfoTotalLen - oldInfoTotalLen;

  const out = new Uint8Array(source.length + delta);
  // 1. Copy everything before Info
  out.set(source.subarray(0, infoOffset), 0);
  // 2. Write new Info header
  out[infoOffset] = 0x15;
  out[infoOffset + 1] = 0x49;
  out[infoOffset + 2] = 0xa9;
  out[infoOffset + 3] = 0x66;
  out.set(newInfoSizeEncoded, infoOffset + 4);
  // 3. Copy old Info payload + append Duration
  const newInfoDataStart = infoOffset + newInfoHeaderLen;
  out.set(source.subarray(infoDataStart, infoEnd), newInfoDataStart);
  out.set(durationElem, newInfoDataStart + infoPayloadLen);
  // 4. Copy everything after old Info
  out.set(source.subarray(infoEnd), newInfoDataStart + newInfoPayloadLen);

  // 5. Update SeekHead positions if present before Info
  const infoRelOffsetEnd = infoEnd - segmentDataStart;
  if (infoOffset > segmentDataStart) {
    shiftSeekHeadOffsets(out, segmentDataStart, infoOffset, infoRelOffsetEnd, delta);
  }

  // 6. Fill Segment payload length if previously unknown 8-byte VINT
  if (segSize.unknown && segSize.length === UNKNOWN_VINT_8.length) {
    const newSegPayloadLen = out.length - segmentDataStart;
    out.set(encodeVintSize8(newSegPayloadLen), segmentOffset + segId.length);
  }

  return out;
}

// ---------------- MP4 / fragmented MP4 duration patcher ----------------

function readBoxType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

interface Mp4Box {
  type: string;
  offset: number;
  headerSize: number;
  dataStart: number;
  end: number;
}

function iterateMp4Boxes(bytes: Uint8Array, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let cursor = start;
  while (cursor + 8 <= end) {
    let size = readUintBE(bytes, cursor, 4);
    const type = readBoxType(bytes, cursor + 4);
    let headerSize = 8;
    if (size === 1) {
      if (cursor + 16 > end) break;
      const hi = readUintBE(bytes, cursor + 8, 4);
      const lo = readUintBE(bytes, cursor + 12, 4);
      size = hi * 0x100000000 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - cursor;
    }
    if (size < headerSize || cursor + size > end) break;
    boxes.push({
      type,
      offset: cursor,
      headerSize,
      dataStart: cursor + headerSize,
      end: cursor + size,
    });
    cursor += size;
  }
  return boxes;
}

function estimateMp4DurationSecFromFragments(
  bytes: Uint8Array,
  topBoxes: Mp4Box[],
  trackTimescales: Map<number, number>,
): number {
  const trackTotals = new Map<number, number>();
  for (const box of topBoxes) {
    if (box.type !== 'moof') continue;
    for (const traf of iterateMp4Boxes(bytes, box.dataStart, box.end)) {
      if (traf.type !== 'traf') continue;
      let trackId = 0;
      let defaultSampleDuration = 0;
      const children = iterateMp4Boxes(bytes, traf.dataStart, traf.end);
      for (const child of children) {
        if (child.type === 'tfhd' && child.end - child.dataStart >= 8) {
          const flags = readUintBE(bytes, child.dataStart + 1, 3);
          trackId = readUintBE(bytes, child.dataStart + 4, 4);
          let p = child.dataStart + 8;
          if (flags & 0x000001) p += 8; // base-data-offset
          if (flags & 0x000002) p += 4; // sample-description-index
          if ((flags & 0x000008) && p + 4 <= child.end) {
            defaultSampleDuration = readUintBE(bytes, p, 4);
          }
        }
      }
      if (trackId === 0) continue;
      let trafDuration = 0;
      for (const child of children) {
        if (child.type !== 'trun' || child.end - child.dataStart < 8) continue;
        const flags = readUintBE(bytes, child.dataStart + 1, 3);
        const sampleCount = readUintBE(bytes, child.dataStart + 4, 4);
        let p = child.dataStart + 8;
        if (flags & 0x000001) p += 4; // data-offset
        if (flags & 0x000004) p += 4; // first-sample-flags
        const hasDuration = (flags & 0x000100) !== 0;
        const hasSize = (flags & 0x000200) !== 0;
        const hasFlags = (flags & 0x000400) !== 0;
        const hasCto = (flags & 0x000800) !== 0;
        for (let s = 0; s < sampleCount; s += 1) {
          if (hasDuration && p + 4 <= child.end) {
            trafDuration += readUintBE(bytes, p, 4);
            p += 4;
          } else {
            trafDuration += defaultSampleDuration;
          }
          if (hasSize) p += 4;
          if (hasFlags) p += 4;
          if (hasCto) p += 4;
        }
      }
      if (trafDuration > 0) {
        trackTotals.set(trackId, (trackTotals.get(trackId) ?? 0) + trafDuration);
      }
    }
  }

  let bestSec = 0;
  for (const [trackId, totalUnits] of trackTotals.entries()) {
    const scale = trackTimescales.get(trackId) ?? 0;
    if (scale > 0) {
      const sec = totalUnits / scale;
      if (sec > bestSec) bestSec = sec;
    }
  }
  return bestSec;
}

export function patchMp4DurationBytes(
  source: Uint8Array,
  fallbackDurationSec: number,
): Uint8Array {
  if (source.length < 24) return source;
  const firstType = readBoxType(source, 4);
  if (firstType !== 'ftyp') return source;

  const topBoxes = iterateMp4Boxes(source, 0, source.length);
  const moov = topBoxes.find((b) => b.type === 'moov');
  if (!moov) return source;

  const moovChildren = iterateMp4Boxes(source, moov.dataStart, moov.end);
  const mvhd = moovChildren.find((b) => b.type === 'mvhd');
  if (!mvhd || mvhd.end - mvhd.dataStart < 20) return source;

  const mvhdVersion = source[mvhd.dataStart];
  const mvhdTimescaleOffset = mvhdVersion === 1 ? mvhd.dataStart + 20 : mvhd.dataStart + 12;
  const mvhdDurationOffset = mvhdVersion === 1 ? mvhd.dataStart + 24 : mvhd.dataStart + 16;
  const mvhdDurationLen = mvhdVersion === 1 ? 8 : 4;
  if (mvhdDurationOffset + mvhdDurationLen > mvhd.end) return source;

  const movieTimescale = readUintBE(source, mvhdTimescaleOffset, 4);
  const existingMovieDuration = readUintBE(source, mvhdDurationOffset, mvhdDurationLen);
  if (movieTimescale <= 0) return source;

  // Already finalized with a positive duration and no moof fragments
  const hasMoof = topBoxes.some((b) => b.type === 'moof');
  if (existingMovieDuration > 0 && !hasMoof) {
    return source;
  }

  // Collect per-track timescales
  const trackTimescales = new Map<number, number>();
  for (const trak of moovChildren) {
    if (trak.type !== 'trak') continue;
    const trakKids = iterateMp4Boxes(source, trak.dataStart, trak.end);
    const tkhd = trakKids.find((b) => b.type === 'tkhd');
    const mdia = trakKids.find((b) => b.type === 'mdia');
    if (!tkhd || !mdia) continue;
    const tkhdVer = source[tkhd.dataStart];
    const trackIdOffset = tkhdVer === 1 ? tkhd.dataStart + 20 : tkhd.dataStart + 12;
    if (trackIdOffset + 4 > tkhd.end) continue;
    const trackId = readUintBE(source, trackIdOffset, 4);
    const mdhd = iterateMp4Boxes(source, mdia.dataStart, mdia.end).find((b) => b.type === 'mdhd');
    if (!mdhd) continue;
    const mdhdVer = source[mdhd.dataStart];
    const scaleOff = mdhdVer === 1 ? mdhd.dataStart + 20 : mdhd.dataStart + 12;
    if (scaleOff + 4 > mdhd.end) continue;
    const mdhdScale = readUintBE(source, scaleOff, 4);
    if (trackId > 0 && mdhdScale > 0) {
      trackTimescales.set(trackId, mdhdScale);
    }
  }

  const fragmentSec = hasMoof
    ? estimateMp4DurationSecFromFragments(source, topBoxes, trackTimescales)
    : 0;
  const targetSec = fragmentSec > 0 ? fragmentSec : fallbackDurationSec;
  if (!Number.isFinite(targetSec) || targetSec <= 0) return source;
  if (existingMovieDuration > 0 && fragmentSec <= 0) return source;

  const out = source.slice();
  const targetMovieUnits = Math.round(targetSec * movieTimescale);
  writeUintBE(out, mvhdDurationOffset, mvhdDurationLen, targetMovieUnits);

  // Update each track tkhd + mdhd duration when 0
  for (const trak of moovChildren) {
    if (trak.type !== 'trak') continue;
    const trakKids = iterateMp4Boxes(out, trak.dataStart, trak.end);
    const tkhd = trakKids.find((b) => b.type === 'tkhd');
    if (tkhd) {
      const tkhdVer = out[tkhd.dataStart];
      const durOff = tkhdVer === 1 ? tkhd.dataStart + 28 : tkhd.dataStart + 20;
      const durLen = tkhdVer === 1 ? 8 : 4;
      if (durOff + durLen <= tkhd.end && readUintBE(out, durOff, durLen) === 0) {
        writeUintBE(out, durOff, durLen, targetMovieUnits);
      }
    }
    const mdia = trakKids.find((b) => b.type === 'mdia');
    if (mdia) {
      const mdhd = iterateMp4Boxes(out, mdia.dataStart, mdia.end).find((b) => b.type === 'mdhd');
      if (mdhd) {
        const mdhdVer = out[mdhd.dataStart];
        const scaleOff = mdhdVer === 1 ? mdhd.dataStart + 20 : mdhd.dataStart + 12;
        const durOff = mdhdVer === 1 ? mdhd.dataStart + 24 : mdhd.dataStart + 16;
        const durLen = mdhdVer === 1 ? 8 : 4;
        if (durOff + durLen <= mdhd.end) {
          const trackScale = readUintBE(out, scaleOff, 4);
          if (trackScale > 0 && readUintBE(out, durOff, durLen) === 0) {
            writeUintBE(out, durOff, durLen, Math.round(targetSec * trackScale));
          }
        }
      }
    }
  }

  // Update mvex -> mehd fragment duration if present
  const mvex = moovChildren.find((b) => b.type === 'mvex');
  if (mvex) {
    const mehd = iterateMp4Boxes(out, mvex.dataStart, mvex.end).find((b) => b.type === 'mehd');
    if (mehd && mehd.end - mehd.dataStart >= 8) {
      const mehdVer = out[mehd.dataStart];
      const durOff = mehd.dataStart + 4;
      const durLen = mehdVer === 1 ? 8 : 4;
      if (durOff + durLen <= mehd.end && readUintBE(out, durOff, durLen) === 0) {
        writeUintBE(out, durOff, durLen, targetMovieUnits);
      }
    }
  }

  return out;
}

export async function fixVideoContainerDuration(
  blob: Blob,
  expectedDurationSec: number,
  extension: 'mp4' | 'webm',
): Promise<Blob> {
  if (!blob || blob.size < 32 || !Number.isFinite(expectedDurationSec) || expectedDurationSec <= 0) {
    return blob;
  }
  if (typeof blob.arrayBuffer !== 'function') {
    return blob;
  }
  try {
    const raw = new Uint8Array(await blob.arrayBuffer());
    const isWebm = matchesWebmMagic(raw);
    const isMp4 = raw.length >= 12 && readBoxType(raw, 4) === 'ftyp';

    let patched: Uint8Array = raw;
    if (isWebm) {
      patched = patchWebmDurationBytes(raw, expectedDurationSec);
    } else if (isMp4) {
      patched = patchMp4DurationBytes(raw, expectedDurationSec);
    } else if (extension === 'webm') {
      patched = patchWebmDurationBytes(raw, expectedDurationSec);
    } else {
      patched = patchMp4DurationBytes(raw, expectedDurationSec);
    }

    if (patched === raw) {
      return blob;
    }
    const copy = new Uint8Array(patched.byteLength);
    copy.set(patched);
    return new Blob([copy.buffer], { type: blob.type || `video/${extension}` });
  } catch {
    return blob;
  }
}
