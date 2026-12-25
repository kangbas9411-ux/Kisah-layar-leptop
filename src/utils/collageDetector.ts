import type { CollageCutRect } from '../types/studio';
import { createId } from './format';

export interface CollageDetectionResult {
  rects: CollageCutRect[];
  outerMargins: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  };
  horizontalLinesCount: number;
  verticalLinesCount: number;
  detectedBorderColor: string | null;
  detectionMethod: 'gutters' | 'seams' | 'single';
  summary: string;
}

interface Band {
  start: number;
  end: number;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface LineProfile {
  isUniform: boolean;
  meanColor: RgbColor;
  meanLum: number;
  dev: number;
  matchFraction: number;
  whiteFraction: number;
  blackFraction: number;
  borderHintFraction: number;
}

interface AnalysisRect {
  ax: number;
  ay: number;
  aw: number;
  ah: number;
}

function getPixelRgb(data: Uint8ClampedArray, width: number, x: number, y: number): RgbColor {
  const idx = (y * width + x) * 4;
  return {
    r: data[idx],
    g: data[idx + 1],
    b: data[idx + 2],
  };
}

function colorDist(a: RgbColor, b: RgbColor): number {
  return (Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)) / 3;
}

function isLikelyBorderTone(color: RgbColor): boolean {
  const maxC = Math.max(color.r, color.g, color.b);
  const minC = Math.min(color.r, color.g, color.b);
  const sat = maxC - minC;
  const lum = (color.r + color.g + color.b) / 3;
  return lum >= 214 || lum <= 44 || sat <= 24;
}

function measureLineProfile(
  data: Uint8ClampedArray,
  width: number,
  axis: 'row' | 'col',
  pos: number,
  spanStart: number,
  spanEnd: number,
  tolerance: number,
  borderHintColor: RgbColor | null,
): LineProfile {
  const span = Math.max(1, spanEnd - spanStart);
  const step = span > 900 ? 2 : 1;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  let whiteCount = 0;
  let blackCount = 0;
  let borderHintCount = 0;

  for (let s = spanStart; s < spanEnd; s += step) {
    const idx = axis === 'row' ? (pos * width + s) * 4 : (s * width + pos) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    sumR += r;
    sumG += g;
    sumB += b;
    count += 1;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;
    const lum = (r + g + b) / 3;

    if (lum >= 212 && sat <= 34) {
      whiteCount += 1;
    } else if (lum <= 44 && sat <= 34) {
      blackCount += 1;
    }

    if (borderHintColor) {
      const dist =
        (Math.abs(r - borderHintColor.r) +
          Math.abs(g - borderHintColor.g) +
          Math.abs(b - borderHintColor.b)) /
        3;
      if (dist <= tolerance * 2.1) {
        borderHintCount += 1;
      }
    }
  }

  const inv = 1 / Math.max(1, count);
  const meanColor = {
    r: sumR * inv,
    g: sumG * inv,
    b: sumB * inv,
  };
  const meanLum = (meanColor.r + meanColor.g + meanColor.b) / 3;

  let totalDev = 0;
  let matching = 0;
  for (let s = spanStart; s < spanEnd; s += step) {
    const idx = axis === 'row' ? (pos * width + s) * 4 : (s * width + pos) * 4;
    const d =
      (Math.abs(data[idx] - meanColor.r) +
        Math.abs(data[idx + 1] - meanColor.g) +
        Math.abs(data[idx + 2] - meanColor.b)) /
      3;
    totalDev += d;
    if (d <= tolerance * 1.45) {
      matching += 1;
    }
  }

  const dev = totalDev * inv;
  const matchFraction = matching * inv;
  const isUniform = dev <= tolerance && matchFraction >= 0.92;

  return {
    isUniform,
    meanColor,
    meanLum,
    dev,
    matchFraction,
    whiteFraction: whiteCount * inv,
    blackFraction: blackCount * inv,
    borderHintFraction: borderHintCount * inv,
  };
}

function estimateLineSpanLum(
  data: Uint8ClampedArray,
  width: number,
  axis: 'row' | 'col',
  pos: number,
  spanStart: number,
  spanEnd: number,
): number {
  const span = Math.max(1, spanEnd - spanStart);
  const step = Math.max(1, Math.floor(span / 48));
  let sum = 0;
  let count = 0;
  for (let s = spanStart; s < spanEnd; s += step) {
    const idx = axis === 'row' ? (pos * width + s) * 4 : (s * width + pos) * 4;
    sum += (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
    count += 1;
  }
  return sum / Math.max(1, count);
}

function isInternalGutterLine(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'row' | 'col',
  pos: number,
  spanStart: number,
  spanEnd: number,
  tolerance: number,
  borderHintColor: RgbColor | null,
  relaxed: boolean,
): boolean {
  const info = measureLineProfile(
    data,
    width,
    axis,
    pos,
    spanStart,
    spanEnd,
    tolerance,
    borderHintColor,
  );

  const matchesBorder = borderHintColor
    ? colorDist(info.meanColor, borderHintColor) <= tolerance * (relaxed ? 2.6 : 2.2)
    : false;

  if (
    info.dev <= tolerance * (relaxed ? 1.25 : 1.0) &&
    info.matchFraction >= (relaxed ? 0.84 : 0.9) &&
    (matchesBorder || isLikelyBorderTone(info.meanColor) || info.dev <= tolerance * 0.55)
  ) {
    return true;
  }

  // Catch thin 1-3px white/black/border grid lines degraded by JPEG compression or anti-aliasing
  const minLineFraction = relaxed ? 0.72 : 0.82;
  const strongBorderLine =
    info.whiteFraction >= minLineFraction ||
    info.blackFraction >= minLineFraction ||
    info.borderHintFraction >= minLineFraction;

  if (!strongBorderLine) {
    return false;
  }

  // Verify the line contrasts against photo pixels on at least one nearby side so flat skies aren't cut
  const maxPos = axis === 'row' ? height - 1 : width - 1;
  const offset = 3;
  const prevPos = Math.max(0, pos - offset);
  const nextPos = Math.min(maxPos, pos + offset);
  const prevLum = estimateLineSpanLum(data, width, axis, prevPos, spanStart, spanEnd);
  const nextLum = estimateLineSpanLum(data, width, axis, nextPos, spanStart, spanEnd);
  const maxDiff = Math.max(Math.abs(info.meanLum - prevLum), Math.abs(info.meanLum - nextLum));
  return maxDiff >= (relaxed ? 14 : 18);
}

function groupMaskIntoBands(mask: boolean[], minGapMerge = 1): Band[] {
  const bands: Band[] = [];
  let inBand = false;
  let start = 0;

  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] && !inBand) {
      inBand = true;
      start = i;
    } else if (!mask[i] && inBand) {
      bands.push({ start, end: i });
      inBand = false;
    }
  }
  if (inBand) {
    bands.push({ start, end: mask.length });
  }

  if (bands.length <= 1) return bands;

  const merged: Band[] = [bands[0]];
  for (let i = 1; i < bands.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = bands[i];
    if (curr.start - prev.end <= minGapMerge) {
      prev.end = curr.end;
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function buildSegmentsFromGutters(
  rangeStart: number,
  rangeEnd: number,
  gutters: Band[],
  minSegmentSize: number,
): Band[] {
  const segments: Band[] = [];
  let cursor = rangeStart;

  for (const g of gutters) {
    if (g.start - cursor >= minSegmentSize) {
      segments.push({ start: cursor, end: g.start });
      cursor = g.end;
    } else if (g.end > cursor && g.start <= cursor + 4) {
      cursor = g.end;
    }
  }

  if (rangeEnd - cursor >= minSegmentSize) {
    segments.push({ start: cursor, end: rangeEnd });
  }

  if (segments.length === 0 && rangeEnd > rangeStart) {
    segments.push({ start: rangeStart, end: rangeEnd });
  }
  return segments;
}

/**
 * Detects straight zero-gap seams where two unrelated photos/panels touch directly.
 * Measures perpendicular RGB discontinuity across the whole span and compares against local neighbors.
 */
function detectStraightSeamIndices(
  data: Uint8ClampedArray,
  width: number,
  axis: 'horizontal' | 'vertical',
  rangeStart: number,
  rangeEnd: number,
  crossStart: number,
  crossEnd: number,
  minPanelSize: number,
  sensitivity: number,
  relaxed = false,
): number[] {
  const len = rangeEnd - rangeStart;
  const crossLen = crossEnd - crossStart;
  if (len < minPanelSize * 2 || crossLen < 12) return [];

  const crossStep = crossLen > 900 ? 2 : 1;
  const minJumpThreshold = (relaxed ? 12 : 16) - (sensitivity / 100) * 6;
  const minCoverage = (relaxed ? 0.56 : 0.66) - (sensitivity / 100) * 0.12;
  const spikeFactor = (relaxed ? 1.95 : 2.35) - (sensitivity / 100) * 0.45;

  const jumpMeans = new Float32Array(len);
  const jumpCoverages = new Float32Array(len);

  for (let i = 1; i < len; i += 1) {
    const pos = rangeStart + i;
    let sumJump = 0;
    let strongCount = 0;
    let count = 0;

    for (let c = crossStart; c < crossEnd; c += crossStep) {
      const idxA = axis === 'horizontal' ? (pos * width + c) * 4 : (c * width + pos) * 4;
      const idxB =
        axis === 'horizontal' ? ((pos - 1) * width + c) * 4 : (c * width + (pos - 1)) * 4;

      const d =
        (Math.abs(data[idxA] - data[idxB]) +
          Math.abs(data[idxA + 1] - data[idxB + 1]) +
          Math.abs(data[idxA + 2] - data[idxB + 2])) /
        3;
      sumJump += d;
      if (d >= minJumpThreshold) {
        strongCount += 1;
      }
      count += 1;
    }

    jumpMeans[i] = sumJump / Math.max(1, count);
    jumpCoverages[i] = strongCount / Math.max(1, count);
  }

  const candidates: Array<{ pos: number; score: number }> = [];
  for (let i = minPanelSize; i <= len - minPanelSize; i += 1) {
    const mean = jumpMeans[i];
    const cov = jumpCoverages[i];
    if (cov < minCoverage) continue;

    let bgSum = 0;
    let bgCnt = 0;
    for (let k = -5; k <= 5; k += 1) {
      if (Math.abs(k) < 2) continue;
      const ni = i + k;
      if (ni >= 1 && ni < len) {
        bgSum += jumpMeans[ni];
        bgCnt += 1;
      }
    }
    const localBg = bgSum / Math.max(1, bgCnt);
    if (mean >= localBg * spikeFactor + 4 && mean >= jumpMeans[i - 1] && mean >= jumpMeans[i + 1]) {
      candidates.push({ pos: rangeStart + i, score: mean * cov });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selected: number[] = [];
  for (const cand of candidates) {
    if (selected.every((existing) => Math.abs(existing - cand.pos) >= minPanelSize)) {
      selected.push(cand.pos);
    }
  }

  return selected.sort((a, b) => a - b);
}

function detectRegionRects(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  minPanelW: number,
  minPanelH: number,
  sensitivity: number,
  borderHintColor: RgbColor | null,
  relaxed: boolean,
): {
  rects: AnalysisRect[];
  hLines: number;
  vLines: number;
  usedSeams: boolean;
} {
  const tolerance = 4 + (sensitivity / 100) * 16;
  const top = ry;
  const bottom = ry + rh;
  const left = rx;
  const right = rx + rw;

  const rowGutterMask: boolean[] = new Array(rh).fill(false);
  for (let offset = 0; offset < rh; offset += 1) {
    const y = top + offset;
    if (
      isInternalGutterLine(
        data,
        width,
        height,
        'row',
        y,
        left,
        right,
        tolerance,
        borderHintColor,
        relaxed,
      )
    ) {
      rowGutterMask[offset] = true;
    }
  }

  const rawRowBands = groupMaskIntoBands(rowGutterMask, 1).map((b) => ({
    start: top + b.start,
    end: top + b.end,
  }));

  const maxHGutterThickness = Math.max(6, Math.floor(rh * 0.15));
  const hGutters = rawRowBands.filter((b) => {
    const thickness = b.end - b.start;
    if (thickness <= maxHGutterThickness) return true;
    if (borderHintColor) {
      const midColor = getPixelRgb(
        data,
        width,
        Math.floor((left + right) / 2),
        Math.floor((b.start + b.end) / 2),
      );
      return colorDist(midColor, borderHintColor) <= tolerance * 2;
    }
    return false;
  });

  let usedSeams = false;
  let hLines = hGutters.length;
  let rowSegments = buildSegmentsFromGutters(top, bottom, hGutters, minPanelH);

  if (hGutters.length === 0) {
    const hSeams = detectStraightSeamIndices(
      data,
      width,
      'horizontal',
      top,
      bottom,
      left,
      right,
      minPanelH,
      sensitivity,
      relaxed,
    );
    if (hSeams.length > 0) {
      usedSeams = true;
      hLines = hSeams.length;
      rowSegments = buildSegmentsFromGutters(
        top,
        bottom,
        hSeams.map((pos) => ({ start: pos, end: pos })),
        minPanelH,
      );
    }
  }

  const rects: AnalysisRect[] = [];
  let vLines = 0;

  for (const rowBand of rowSegments) {
    const colGutterMask: boolean[] = new Array(rw).fill(false);
    for (let offset = 0; offset < rw; offset += 1) {
      const x = left + offset;
      if (
        isInternalGutterLine(
          data,
          width,
          height,
          'col',
          x,
          rowBand.start,
          rowBand.end,
          tolerance,
          borderHintColor,
          relaxed,
        )
      ) {
        colGutterMask[offset] = true;
      }
    }

    const rawColBands = groupMaskIntoBands(colGutterMask, 1).map((b) => ({
      start: left + b.start,
      end: left + b.end,
    }));

    const maxVGutterThickness = Math.max(6, Math.floor(rw * 0.15));
    const vGutters = rawColBands.filter((b) => b.end - b.start <= maxVGutterThickness);

    let colSegments: Band[];
    if (vGutters.length > 0) {
      vLines += vGutters.length;
      colSegments = buildSegmentsFromGutters(left, right, vGutters, minPanelW);
    } else {
      const vSeams = detectStraightSeamIndices(
        data,
        width,
        'vertical',
        left,
        right,
        rowBand.start,
        rowBand.end,
        minPanelW,
        sensitivity,
        relaxed,
      );
      if (vSeams.length > 0) {
        usedSeams = true;
        vLines += vSeams.length;
        colSegments = buildSegmentsFromGutters(
          left,
          right,
          vSeams.map((pos) => ({ start: pos, end: pos })),
          minPanelW,
        );
      } else {
        colSegments = [{ start: left, end: right }];
      }
    }

    for (const colBand of colSegments) {
      rects.push({
        ax: colBand.start,
        ay: rowBand.start,
        aw: colBand.end - colBand.start,
        ah: rowBand.end - rowBand.start,
      });
    }
  }

  return { rects, hLines, vLines, usedSeams };
}

function lowerSliceMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const subset = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.6)));
  return subset[Math.floor(subset.length / 2)];
}

/**
 * Probes near an expected grid split coordinate inside an oversized block for any faint
 * divider line or edge jump (used when sibling cells already established the grid size).
 */
function findEvidencedSplitNear(
  data: Uint8ClampedArray,
  width: number,
  axis: 'row' | 'col',
  expectedPos: number,
  spanStart: number,
  spanEnd: number,
  tolerance: number,
  borderHintColor: RgbColor | null,
): { start: number; end: number } | null {
  const searchRadius = 10;
  let bestPos = -1;
  let bestScore = 0;

  for (let delta = -searchRadius; delta <= searchRadius; delta += 1) {
    const p = Math.round(expectedPos + delta);
    if (p <= 1 || (axis === 'col' && p >= width - 1)) continue;
    const profile = measureLineProfile(
      data,
      width,
      axis,
      p,
      spanStart,
      spanEnd,
      tolerance,
      borderHintColor,
    );
    const borderScore = Math.max(
      profile.whiteFraction,
      profile.blackFraction,
      profile.borderHintFraction,
    );
    if (borderScore >= 0.58) {
      const score = borderScore + (profile.isUniform ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestPos = p;
      }
    }
  }

  if (bestPos >= 0) {
    // Expand contiguous border pixels around bestPos (usually 1-4px)
    let gStart = bestPos;
    let gEnd = bestPos + 1;
    for (let step = 1; step <= 4; step += 1) {
      const prev = measureLineProfile(
        data,
        width,
        axis,
        bestPos - step,
        spanStart,
        spanEnd,
        tolerance,
        borderHintColor,
      );
      if (Math.max(prev.whiteFraction, prev.blackFraction, prev.borderHintFraction) >= 0.58) {
        gStart = bestPos - step;
      } else {
        break;
      }
    }
    for (let step = 1; step <= 4; step += 1) {
      const next = measureLineProfile(
        data,
        width,
        axis,
        bestPos + step,
        spanStart,
        spanEnd,
        tolerance,
        borderHintColor,
      );
      if (Math.max(next.whiteFraction, next.blackFraction, next.borderHintFraction) >= 0.58) {
        gEnd = bestPos + step + 1;
      } else {
        break;
      }
    }
    return { start: gStart, end: gEnd };
  }

  // Fallback check: strong edge jump seam right near expectedPos
  const span = Math.max(1, spanEnd - spanStart);
  const step = span > 800 ? 2 : 1;
  let bestSeamPos = -1;
  let bestSeamScore = 0;

  for (let delta = -searchRadius; delta <= searchRadius; delta += 1) {
    const p = Math.round(expectedPos + delta);
    if (p <= 2) continue;
    let sumJump = 0;
    let strong = 0;
    let cnt = 0;
    for (let s = spanStart; s < spanEnd; s += step) {
      const idxA = axis === 'row' ? (p * width + s) * 4 : (s * width + p) * 4;
      const idxB = axis === 'row' ? ((p - 1) * width + s) * 4 : (s * width + (p - 1)) * 4;
      const d =
        (Math.abs(data[idxA] - data[idxB]) +
          Math.abs(data[idxA + 1] - data[idxB + 1]) +
          Math.abs(data[idxA + 2] - data[idxB + 2])) /
        3;
      sumJump += d;
      if (d >= 10) strong += 1;
      cnt += 1;
    }
    const meanJump = sumJump / Math.max(1, cnt);
    const cov = strong / Math.max(1, cnt);
    if (cov >= 0.48 && meanJump >= 11 && meanJump * cov > bestSeamScore) {
      bestSeamScore = meanJump * cov;
      bestSeamPos = p;
    }
  }

  if (bestSeamPos >= 0) {
    return { start: bestSeamPos, end: bestSeamPos };
  }
  return null;
}

function splitByProjectedGridEvidence(
  rect: AnalysisRect,
  refW: number,
  refH: number,
  data: Uint8ClampedArray,
  width: number,
  tolerance: number,
  borderHintColor: RgbColor | null,
): AnalysisRect[] {
  const rowCount = Math.round(rect.ah / Math.max(12, refH));
  const colCount = Math.round(rect.aw / Math.max(12, refW));

  let rowBands: Band[] = [{ start: rect.ay, end: rect.ay + rect.ah }];
  if (rowCount >= 2 && Math.abs(rect.ah / rowCount - refH) <= refH * 0.25) {
    const hSplits: Band[] = [];
    const stepH = rect.ah / rowCount;
    for (let r = 1; r < rowCount; r += 1) {
      const found = findEvidencedSplitNear(
        data,
        width,
        'row',
        rect.ay + r * stepH,
        rect.ax,
        rect.ax + rect.aw,
        tolerance,
        borderHintColor,
      );
      if (found) hSplits.push(found);
    }
    if (hSplits.length > 0) {
      rowBands = buildSegmentsFromGutters(
        rect.ay,
        rect.ay + rect.ah,
        hSplits,
        Math.max(10, Math.floor(refH * 0.5)),
      );
    }
  }

  const out: AnalysisRect[] = [];
  for (const rb of rowBands) {
    let colBands: Band[] = [{ start: rect.ax, end: rect.ax + rect.aw }];
    if (colCount >= 2 && Math.abs(rect.aw / colCount - refW) <= refW * 0.25) {
      const vSplits: Band[] = [];
      const stepW = rect.aw / colCount;
      for (let c = 1; c < colCount; c += 1) {
        const found = findEvidencedSplitNear(
          data,
          width,
          'col',
          rect.ax + c * stepW,
          rb.start,
          rb.end,
          tolerance,
          borderHintColor,
        );
        if (found) vSplits.push(found);
      }
      if (vSplits.length > 0) {
        colBands = buildSegmentsFromGutters(
          rect.ax,
          rect.ax + rect.aw,
          vSplits,
          Math.max(10, Math.floor(refW * 0.5)),
        );
      }
    }

    for (const cb of colBands) {
      out.push({
        ax: cb.start,
        ay: rb.start,
        aw: cb.end - cb.start,
        ah: rb.end - rb.start,
      });
    }
  }

  return out;
}

function refineOversizedRects(
  initialRects: AnalysisRect[],
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sensitivity: number,
  borderHintColor: RgbColor | null,
): { rects: AnalysisRect[]; usedSeams: boolean } {
  if (initialRects.length < 2) {
    return { rects: initialRects, usedSeams: false };
  }

  let current = [...initialRects];
  let usedSeams = false;
  const boostedSens = Math.min(100, sensitivity + 25);
  const tolerance = 4 + (boostedSens / 100) * 16;

  for (let pass = 0; pass < 3; pass += 1) {
    const refW = lowerSliceMedian(current.map((r) => r.aw));
    const refH = lowerSliceMedian(current.map((r) => r.ah));
    if (refW < 12 || refH < 12) break;

    let changed = false;
    const nextList: AnalysisRect[] = [];

    for (const rect of current) {
      const tooWide = rect.aw >= refW * 1.62;
      const tooTall = rect.ah >= refH * 1.62;

      if (!tooWide && !tooTall) {
        nextList.push(rect);
        continue;
      }

      const subMinW = Math.max(10, Math.floor(refW * 0.52));
      const subMinH = Math.max(10, Math.floor(refH * 0.52));
      const localRes = detectRegionRects(
        data,
        width,
        height,
        rect.ax,
        rect.ay,
        rect.aw,
        rect.ah,
        subMinW,
        subMinH,
        boostedSens,
        borderHintColor,
        true,
      );

      if (localRes.rects.length > 1) {
        changed = true;
        if (localRes.usedSeams) usedSeams = true;
        nextList.push(...localRes.rects);
        continue;
      }

      const projected = splitByProjectedGridEvidence(
        rect,
        refW,
        refH,
        data,
        width,
        tolerance,
        borderHintColor,
      );
      if (projected.length > 1) {
        changed = true;
        nextList.push(...projected);
      } else {
        nextList.push(rect);
      }
    }

    current = nextList;
    if (!changed) break;
  }

  return { rects: current, usedSeams };
}

/**
 * Smart local computer-vision panel & divider line detector.
 * Stage 1: Trims uniform outer margins (top, bottom, left, right).
 * Stage 2: Detects horizontal & per-row vertical gutters/thin borders (supports dense 20/30/50+ panel grids).
 * Stage 3: Falls back to straight seam spike detection for borderless touching collages.
 * Stage 4: Recursively refines any oversized merged block (e.g. when a faint line was missed in a dense grid).
 */
export function detectCollagePanelsFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sensitivity = 60,
  origWidth = width,
  origHeight = height,
): CollageDetectionResult {
  if (width < 12 || height < 12) {
    return {
      rects: [
        {
          id: createId('rect'),
          index: 0,
          row: 0,
          col: 0,
          x: 0,
          y: 0,
          width: origWidth,
          height: origHeight,
        },
      ],
      outerMargins: { left: 0, top: 0, right: 0, bottom: 0 },
      horizontalLinesCount: 0,
      verticalLinesCount: 0,
      detectedBorderColor: null,
      detectionMethod: 'single',
      summary: 'Gambar terlalu kecil untuk deteksi otomatis.',
    };
  }

  const clampedSens = Math.max(0, Math.min(100, sensitivity));
  const tolerance = 4 + (clampedSens / 100) * 16;

  const corners = [
    getPixelRgb(data, width, 1, 1),
    getPixelRgb(data, width, width - 2, 1),
    getPixelRgb(data, width, 1, height - 2),
    getPixelRgb(data, width, width - 2, height - 2),
  ];
  const cornerAgreement = colorDist(corners[0], corners[3]) <= tolerance * 2;
  const borderHintColor = cornerAgreement ? corners[0] : null;

  // 1. Detect outer margins
  const maxMarginY = Math.floor(height * 0.22);
  const maxMarginX = Math.floor(width * 0.22);

  let top = 0;
  while (top < maxMarginY) {
    const info = measureLineProfile(data, width, 'row', top, 0, width, tolerance, borderHintColor);
    if (!info.isUniform) break;
    top += 1;
  }

  let bottom = height;
  while (bottom > height - maxMarginY && bottom > top + 20) {
    const info = measureLineProfile(
      data,
      width,
      'row',
      bottom - 1,
      0,
      width,
      tolerance,
      borderHintColor,
    );
    if (!info.isUniform) break;
    bottom -= 1;
  }

  let left = 0;
  while (left < maxMarginX) {
    const info = measureLineProfile(
      data,
      width,
      'col',
      left,
      top,
      bottom,
      tolerance,
      borderHintColor,
    );
    if (!info.isUniform) break;
    left += 1;
  }

  let right = width;
  while (right > width - maxMarginX && right > left + 20) {
    const info = measureLineProfile(
      data,
      width,
      'col',
      right - 1,
      top,
      bottom,
      tolerance,
      borderHintColor,
    );
    if (!info.isUniform) break;
    right -= 1;
  }

  const contentW = Math.max(1, right - left);
  const contentH = Math.max(1, bottom - top);
  // 3.2% threshold supports dense 20, 30, 50+ panel grids (up to ~20 rows/cols) cleanly
  const minPanelH = Math.max(12, Math.floor(contentH * 0.032));
  const minPanelW = Math.max(12, Math.floor(contentW * 0.032));

  // 2. Primary full-region detection
  const primary = detectRegionRects(
    data,
    width,
    height,
    left,
    top,
    contentW,
    contentH,
    minPanelW,
    minPanelH,
    clampedSens,
    borderHintColor,
    false,
  );

  // 3. Refine any oversized block (e.g. merged multi-box chunks in dense collages)
  const refined = refineOversizedRects(
    primary.rects,
    data,
    width,
    height,
    clampedSens,
    borderHintColor,
  );

  // Sort in visual reading order (top-to-bottom rows, left-to-right columns)
  const rowTolerance = Math.max(8, Math.round(lowerSliceMedian(refined.rects.map((r) => r.ah)) * 0.35));
  const sorted = [...refined.rects].sort((a, b) => {
    if (Math.abs(a.ay - b.ay) > rowTolerance) {
      return a.ay - b.ay;
    }
    return a.ax - b.ax;
  });

  const scaleX = origWidth / width;
  const scaleY = origHeight / height;
  const rects: CollageCutRect[] = [];
  let currentRow = 0;
  let currentCol = 0;
  let prevRowY = sorted[0]?.ay ?? 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const ar = sorted[i];
    if (i > 0 && Math.abs(ar.ay - prevRowY) > rowTolerance) {
      currentRow += 1;
      currentCol = 0;
      prevRowY = ar.ay;
    } else if (i > 0) {
      currentCol += 1;
    }

    const rx = Math.max(0, Math.round(ar.ax * scaleX));
    const ry = Math.max(0, Math.round(ar.ay * scaleY));
    const rw = Math.max(1, Math.min(origWidth - rx, Math.round(ar.aw * scaleX)));
    const rh = Math.max(1, Math.min(origHeight - ry, Math.round(ar.ah * scaleY)));

    rects.push({
      id: createId('rect'),
      index: i,
      row: currentRow,
      col: currentCol,
      x: rx,
      y: ry,
      width: rw,
      height: rh,
    });
  }

  const detectedBorderColor = borderHintColor
    ? `rgb(${Math.round(borderHintColor.r)}, ${Math.round(borderHintColor.g)}, ${Math.round(borderHintColor.b)})`
    : null;

  const usedSeamDetection = primary.usedSeams || refined.usedSeams;
  const detectionMethod: CollageDetectionResult['detectionMethod'] =
    rects.length <= 1 ? 'single' : usedSeamDetection ? 'seams' : 'gutters';

  const rowCount = rects.length > 0 ? currentRow + 1 : 0;
  const summary =
    rects.length > 1
      ? `Otomatis terdeteksi & dipotong presisi menjadi ${rects.length} panel (${rowCount} baris).`
      : `Terdeteksi 1 panel penuh. Naikkan sensitivitas atau buka Sesuaikan Garis jika ingin membagi manual.`;

  return {
    rects,
    outerMargins: {
      left: Math.round(left * scaleX),
      top: Math.round(top * scaleY),
      right: Math.round((width - right) * scaleX),
      bottom: Math.round((height - bottom) * scaleY),
    },
    horizontalLinesCount: Math.max(primary.hLines, rowCount > 1 ? rowCount - 1 : 0),
    verticalLinesCount: primary.vLines,
    detectedBorderColor,
    detectionMethod,
    summary,
  };
}
