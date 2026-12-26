import type { CollageBorderColorMode, CollageCutRect } from '../types/studio';
import { createId } from './format';

export interface DetectCollageOptions {
  borderColorMode?: CollageBorderColorMode;
  customBorderHex?: string;
  strictBorderOnly?: boolean;
  insetPx?: number;
}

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
  detectionMethod: 'white_border' | 'strict_border' | 'gutters' | 'seams' | 'single';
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

export function parseHexColorToRgb(hex?: string | null): RgbColor | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  return null;
}

function isLikelyBorderTone(color: RgbColor): boolean {
  const maxC = Math.max(color.r, color.g, color.b);
  const minC = Math.min(color.r, color.g, color.b);
  const sat = maxC - minC;
  const lum = (color.r + color.g + color.b) / 3;
  return lum >= 224 || lum <= 36 || sat <= 20;
}

function matchesStrictBorderPixel(
  r: number,
  g: number,
  b: number,
  mode: 'white' | 'black' | 'custom',
  targetColor: RgbColor,
  sensitivity: number,
): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const sat = maxC - minC;

  if (mode === 'white') {
    // Crisp white border line with mild JPEG tolerance; rejects skies, cream, grey roads
    const minChannel = Math.round(244 - (sensitivity / 100) * 26); // sens 60 => 228
    const maxSat = Math.round(12 + (sensitivity / 100) * 18); // sens 60 => 23
    return r >= minChannel && g >= minChannel && b >= minChannel && sat <= maxSat;
  }

  if (mode === 'black') {
    const maxChannel = Math.round(14 + (sensitivity / 100) * 32); // sens 60 => 33
    const maxSat = Math.round(12 + (sensitivity / 100) * 18);
    return r <= maxChannel && g <= maxChannel && b <= maxChannel && sat <= maxSat;
  }

  const maxDist = 10 + (sensitivity / 100) * 28; // sens 60 => ~27
  const d =
    (Math.abs(r - targetColor.r) + Math.abs(g - targetColor.g) + Math.abs(b - targetColor.b)) / 3;
  return d <= maxDist;
}

function measureStrictBorderFraction(
  data: Uint8ClampedArray,
  width: number,
  axis: 'row' | 'col',
  pos: number,
  spanStart: number,
  spanEnd: number,
  mode: 'white' | 'black' | 'custom',
  targetColor: RgbColor,
  sensitivity: number,
): number {
  const span = Math.max(1, spanEnd - spanStart);
  const step = span > 1200 ? 2 : 1;
  let match = 0;
  let total = 0;
  for (let s = spanStart; s < spanEnd; s += step) {
    const idx = axis === 'row' ? (pos * width + s) * 4 : (s * width + pos) * 4;
    if (
      matchesStrictBorderPixel(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        mode,
        targetColor,
        sensitivity,
      )
    ) {
      match += 1;
    }
    total += 1;
  }
  return match / Math.max(1, total);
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

/**
 * Checks whether a candidate border band has real photo contrast on at least one nearby side
 * (and preferably both sides for internal dividers), preventing bright skies or white walls
 * inside a photo from ever being mistaken for a grid divider line.
 */
function bandHasPhotoContrast(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'row' | 'col',
  band: Band,
  spanStart: number,
  spanEnd: number,
  mode: 'white' | 'black' | 'custom',
  targetColor: RgbColor,
  sensitivity: number,
): boolean {
  const maxPos = axis === 'row' ? height - 1 : width - 1;
  const beforePos = Math.max(0, band.start - 3);
  const afterPos = Math.min(maxPos, band.end + 2);
  const beforeFrac =
    band.start > 2
      ? measureStrictBorderFraction(
          data,
          width,
          axis,
          beforePos,
          spanStart,
          spanEnd,
          mode,
          targetColor,
          sensitivity,
        )
      : 1;
  const afterFrac =
    band.end < maxPos - 2
      ? measureStrictBorderFraction(
          data,
          width,
          axis,
          afterPos,
          spanStart,
          spanEnd,
          mode,
          targetColor,
          sensitivity,
        )
      : 1;

  // Real divider lines sit between two photo regions (neither side is also mostly border color)
  return beforeFrac < 0.72 && afterFrac < 0.72;
}

/**
 * Shrinks a cropped box tightly inward ONLY when a thin residual border sliver clings
 * to an edge (never eats into multi-row bright skies or white walls inside a photo).
 */
function trimBoxStrictBorder(
  data: Uint8ClampedArray,
  width: number,
  rect: AnalysisRect,
  mode: 'white' | 'black' | 'custom',
  targetColor: RgbColor,
  sensitivity: number,
): AnalysisRect {
  let x1 = rect.ax;
  let y1 = rect.ay;
  let x2 = rect.ax + rect.aw;
  let y2 = rect.ay + rect.ah;

  const maxTrimX = Math.min(6, Math.floor(rect.aw * 0.04));
  const maxTrimY = Math.min(6, Math.floor(rect.ah * 0.04));
  const edgeThreshold = 0.94;
  const lookAhead = 4;

  // Top edge: only trim if real non-border photo pixels appear right below the thin sliver
  let trimmed = 0;
  while (trimmed < maxTrimY && y2 - y1 > 12) {
    const frac = measureStrictBorderFraction(
      data, width, 'row', y1, x1, x2, mode, targetColor, sensitivity,
    );
    if (frac < edgeThreshold) break;
    const aheadPos = Math.min(y2 - 1, y1 + lookAhead);
    const aheadFrac = measureStrictBorderFraction(
      data, width, 'row', aheadPos, x1, x2, mode, targetColor, sensitivity,
    );
    if (aheadFrac >= 0.85) break; // bright sky/wall inside photo, NOT a residual border sliver
    y1 += 1;
    trimmed += 1;
  }

  trimmed = 0;
  while (trimmed < maxTrimY && y2 - y1 > 12) {
    const frac = measureStrictBorderFraction(
      data, width, 'row', y2 - 1, x1, x2, mode, targetColor, sensitivity,
    );
    if (frac < edgeThreshold) break;
    const aheadPos = Math.max(y1, y2 - 1 - lookAhead);
    const aheadFrac = measureStrictBorderFraction(
      data, width, 'row', aheadPos, x1, x2, mode, targetColor, sensitivity,
    );
    if (aheadFrac >= 0.85) break;
    y2 -= 1;
    trimmed += 1;
  }

  trimmed = 0;
  while (trimmed < maxTrimX && x2 - x1 > 12) {
    const frac = measureStrictBorderFraction(
      data, width, 'col', x1, y1, y2, mode, targetColor, sensitivity,
    );
    if (frac < edgeThreshold) break;
    const aheadPos = Math.min(x2 - 1, x1 + lookAhead);
    const aheadFrac = measureStrictBorderFraction(
      data, width, 'col', aheadPos, y1, y2, mode, targetColor, sensitivity,
    );
    if (aheadFrac >= 0.85) break;
    x1 += 1;
    trimmed += 1;
  }

  trimmed = 0;
  while (trimmed < maxTrimX && x2 - x1 > 12) {
    const frac = measureStrictBorderFraction(
      data, width, 'col', x2 - 1, y1, y2, mode, targetColor, sensitivity,
    );
    if (frac < edgeThreshold) break;
    const aheadPos = Math.max(x1, x2 - 1 - lookAhead);
    const aheadFrac = measureStrictBorderFraction(
      data, width, 'col', aheadPos, y1, y2, mode, targetColor, sensitivity,
    );
    if (aheadFrac >= 0.85) break;
    x2 -= 1;
    trimmed += 1;
  }

  return { ax: x1, ay: y1, aw: Math.max(1, x2 - x1), ah: Math.max(1, y2 - y1) };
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
 * Dedicated precision detector strictly locked to an explicit divider color
 * (e.g. crisp white lines, black lines, or user-chosen hex color).
 * NEVER falls back to edge-seam slicing inside photos!
 */
function detectByStrictBorderColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  mode: 'white' | 'black' | 'custom',
  targetColor: RgbColor,
  sensitivity: number,
): {
  rects: AnalysisRect[];
  margins: { left: number; top: number; right: number; bottom: number };
  hLines: number;
  vLines: number;
} {
  // Coverage requirement stays high so bright skies/walls inside one photo never trigger cuts
  const minCoverage = Math.max(0.92, Math.min(0.98, 0.96 - (sensitivity / 100) * 0.04));
  const outerMaxY = Math.floor(height * 0.18);
  const outerMaxX = Math.floor(width * 0.18);
  const outerMinFrac = 0.92;

  // 1. Trim exact outer border lines of the chosen color ONLY
  let top = 0;
  while (top < outerMaxY) {
    if (
      measureStrictBorderFraction(data, width, 'row', top, 0, width, mode, targetColor, sensitivity) <
      outerMinFrac
    ) {
      break;
    }
    top += 1;
  }

  let bottom = height;
  while (bottom > height - outerMaxY && bottom > top + 20) {
    if (
      measureStrictBorderFraction(
        data,
        width,
        'row',
        bottom - 1,
        0,
        width,
        mode,
        targetColor,
        sensitivity,
      ) < outerMinFrac
    ) {
      break;
    }
    bottom -= 1;
  }

  let left = 0;
  while (left < outerMaxX) {
    if (
      measureStrictBorderFraction(
        data,
        width,
        'col',
        left,
        top,
        bottom,
        mode,
        targetColor,
        sensitivity,
      ) < outerMinFrac
    ) {
      break;
    }
    left += 1;
  }

  let right = width;
  while (right > width - outerMaxX && right > left + 20) {
    if (
      measureStrictBorderFraction(
        data,
        width,
        'col',
        right - 1,
        top,
        bottom,
        mode,
        targetColor,
        sensitivity,
      ) < outerMinFrac
    ) {
      break;
    }
    right -= 1;
  }

  const contentW = Math.max(1, right - left);
  const contentH = Math.max(1, bottom - top);
  const minPanelH = Math.max(16, Math.floor(contentH * 0.04));
  const minPanelW = Math.max(16, Math.floor(contentW * 0.04));
  const maxHGutter = Math.max(24, Math.floor(contentH * 0.08));
  const maxVGutter = Math.max(24, Math.floor(contentW * 0.08));

  // Helper: real edge-to-edge divider lines (even with JPEG noise) remain present right at BOTH ends,
  // whereas internal photo lines (poles, window frames, horizons) stop short of the box border.
  const hasBorderAtBothEnds = (
    axis: 'row' | 'col',
    pos: number,
    spanStart: number,
    spanEnd: number,
  ): boolean => {
    const span = spanEnd - spanStart;
    if (span < 12) return false;
    const cap = Math.max(4, Math.min(12, Math.floor(span * 0.08)));
    const startFrac = measureStrictBorderFraction(
      data,
      width,
      axis,
      pos,
      spanStart,
      spanStart + cap,
      mode,
      targetColor,
      sensitivity,
    );
    const endFrac = measureStrictBorderFraction(
      data,
      width,
      axis,
      pos,
      spanEnd - cap,
      spanEnd,
      mode,
      targetColor,
      sensitivity,
    );
    return startFrac >= 0.65 && endFrac >= 0.65;
  };

  // 2. Detect full-width horizontal border bands (also catches thin anti-aliased JPEG dividers
  //    that span edge-to-edge with clear photo contrast on both sides!)
  const aaMinCoverage = Math.max(0.76, minCoverage - 0.16);
  const rowMask: boolean[] = new Array(contentH).fill(false);
  for (let offset = 0; offset < contentH; offset += 1) {
    const y = top + offset;
    const frac = measureStrictBorderFraction(
      data,
      width,
      'row',
      y,
      left,
      right,
      mode,
      targetColor,
      sensitivity,
    );
    if (frac >= minCoverage) {
      rowMask[offset] = true;
    } else if (
      frac >= aaMinCoverage &&
      y > top + 2 &&
      y < bottom - 3 &&
      hasBorderAtBothEnds('row', y, left, right)
    ) {
      const prevF = measureStrictBorderFraction(
        data,
        width,
        'row',
        y - 2,
        left,
        right,
        mode,
        targetColor,
        sensitivity,
      );
      const nextF = measureStrictBorderFraction(
        data,
        width,
        'row',
        y + 2,
        left,
        right,
        mode,
        targetColor,
        sensitivity,
      );
      if (prevF < 0.45 && nextF < 0.45) {
        rowMask[offset] = true;
      }
    }
  }

  const hGutters = groupMaskIntoBands(rowMask, 1)
    .map((b) => ({ start: top + b.start, end: top + b.end }))
    .filter((b) => {
      const thick = b.end - b.start;
      if (thick > maxHGutter) return false;
      return bandHasPhotoContrast(
        data,
        width,
        height,
        'row',
        b,
        left,
        right,
        mode,
        targetColor,
        sensitivity,
      );
    });

  const rowSegments = buildSegmentsFromGutters(top, bottom, hGutters, minPanelH);

  // 3. Detect vertical border bands cleanly inside each row (supports uniform & staggered grids)
  const rects: AnalysisRect[] = [];
  let maxVLines = 0;

  for (const rowBand of rowSegments) {
    const colMask: boolean[] = new Array(contentW).fill(false);
    for (let offset = 0; offset < contentW; offset += 1) {
      const x = left + offset;
      const frac = measureStrictBorderFraction(
        data,
        width,
        'col',
        x,
        rowBand.start,
        rowBand.end,
        mode,
        targetColor,
        sensitivity,
      );
      if (frac >= minCoverage) {
        colMask[offset] = true;
      } else if (
        frac >= aaMinCoverage &&
        x > left + 2 &&
        x < right - 3 &&
        hasBorderAtBothEnds('col', x, rowBand.start, rowBand.end)
      ) {
        const prevF = measureStrictBorderFraction(
          data,
          width,
          'col',
          x - 2,
          rowBand.start,
          rowBand.end,
          mode,
          targetColor,
          sensitivity,
        );
        const nextF = measureStrictBorderFraction(
          data,
          width,
          'col',
          x + 2,
          rowBand.start,
          rowBand.end,
          mode,
          targetColor,
          sensitivity,
        );
        if (prevF < 0.45 && nextF < 0.45) {
          colMask[offset] = true;
        }
      }
    }

    const vGutters = groupMaskIntoBands(colMask, 1)
      .map((b) => ({ start: left + b.start, end: left + b.end }))
      .filter((b) => {
        const thick = b.end - b.start;
        if (thick > maxVGutter) return false;
        return bandHasPhotoContrast(
          data,
          width,
          height,
          'col',
          b,
          rowBand.start,
          rowBand.end,
          mode,
          targetColor,
          sensitivity,
        );
      });

    maxVLines = Math.max(maxVLines, vGutters.length);
    const colSegments = buildSegmentsFromGutters(left, right, vGutters, minPanelW);

    for (const colBand of colSegments) {
      const rawBox: AnalysisRect = {
        ax: colBand.start,
        ay: rowBand.start,
        aw: colBand.end - colBand.start,
        ah: rowBand.end - rowBand.start,
      };
      // Shrink away any stray border pixels clinging to any box edge
      rects.push(trimBoxStrictBorder(data, width, rawBox, mode, targetColor, sensitivity));
    }
  }

  return {
    rects,
    margins: { left, top, right: width - right, bottom: height - bottom },
    hLines: hGutters.length,
    vLines: maxVLines,
  };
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

    if (lum >= 228 && sat <= 22) {
      whiteCount += 1;
    } else if (lum <= 36 && sat <= 22) {
      blackCount += 1;
    }

    if (borderHintColor) {
      const dist =
        (Math.abs(r - borderHintColor.r) +
          Math.abs(g - borderHintColor.g) +
          Math.abs(b - borderHintColor.b)) /
        3;
      if (dist <= tolerance * 2.0) {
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
    if (d <= tolerance * 1.4) {
      matching += 1;
    }
  }

  const dev = totalDev * inv;
  const matchFraction = matching * inv;
  const isUniform = dev <= tolerance && matchFraction >= 0.93;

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
    ? colorDist(info.meanColor, borderHintColor) <= tolerance * (relaxed ? 2.2 : 1.9)
    : false;

  if (
    info.dev <= tolerance * (relaxed ? 1.15 : 0.95) &&
    info.matchFraction >= (relaxed ? 0.88 : 0.93) &&
    (matchesBorder || isLikelyBorderTone(info.meanColor))
  ) {
    return true;
  }

  // Tightened thresholds so bright skies or light walls inside a photo don't trigger cuts
  const minLineFraction = relaxed ? 0.82 : 0.88;
  const strongBorderLine =
    info.whiteFraction >= minLineFraction ||
    info.blackFraction >= minLineFraction ||
    info.borderHintFraction >= minLineFraction;

  if (!strongBorderLine) {
    return false;
  }

  const maxPos = axis === 'row' ? height - 1 : width - 1;
  const offset = 3;
  const prevPos = Math.max(0, pos - offset);
  const nextPos = Math.min(maxPos, pos + offset);
  const prevLum = estimateLineSpanLum(data, width, axis, prevPos, spanStart, spanEnd);
  const nextLum = estimateLineSpanLum(data, width, axis, nextPos, spanStart, spanEnd);
  const maxDiff = Math.max(Math.abs(info.meanLum - prevLum), Math.abs(info.meanLum - nextLum));
  return maxDiff >= (relaxed ? 18 : 22);
}

/**
 * Detects straight zero-gap seams where two unrelated photos/panels touch directly.
 * Only used when strictBorderOnly is FALSE and NO explicit white/black divider lines were found.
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
): number[] {
  const len = rangeEnd - rangeStart;
  const crossLen = crossEnd - crossStart;
  if (len < minPanelSize * 2 || crossLen < 12) return [];

  const crossStep = crossLen > 900 ? 2 : 1;
  const minJumpThreshold = 16 - (sensitivity / 100) * 5;
  const minCoverage = 0.72 - (sensitivity / 100) * 0.1;
  const spikeFactor = 2.45 - (sensitivity / 100) * 0.4;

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
    if (mean >= localBg * spikeFactor + 5 && mean >= jumpMeans[i - 1] && mean >= jumpMeans[i + 1]) {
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
  allowSeamFallback: boolean,
): {
  rects: AnalysisRect[];
  hLines: number;
  vLines: number;
  usedSeams: boolean;
} {
  const tolerance = 4 + (sensitivity / 100) * 14;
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
        false,
      )
    ) {
      rowGutterMask[offset] = true;
    }
  }

  const maxHGutterThickness = Math.max(12, Math.floor(rh * 0.085));
  const hGutters = groupMaskIntoBands(rowGutterMask, 1)
    .map((b) => ({ start: top + b.start, end: top + b.end }))
    .filter((b) => b.end - b.start <= maxHGutterThickness);

  let usedSeams = false;
  let hLines = hGutters.length;
  let rowSegments = buildSegmentsFromGutters(top, bottom, hGutters, minPanelH);

  if (hGutters.length === 0 && allowSeamFallback) {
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
          false,
        )
      ) {
        colGutterMask[offset] = true;
      }
    }

    const maxVGutterThickness = Math.max(12, Math.floor(rw * 0.085));
    const vGutters = groupMaskIntoBands(colGutterMask, 1)
      .map((b) => ({ start: left + b.start, end: left + b.end }))
      .filter((b) => b.end - b.start <= maxVGutterThickness);

    let colSegments: Band[];
    if (vGutters.length > 0) {
      vLines = Math.max(vLines, vGutters.length);
      colSegments = buildSegmentsFromGutters(left, right, vGutters, minPanelW);
    } else if (allowSeamFallback) {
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
      );
      if (vSeams.length > 0) {
        usedSeams = true;
        vLines = Math.max(vLines, vSeams.length);
        colSegments = buildSegmentsFromGutters(
          left,
          right,
          vSeams.map((pos) => ({ start: pos, end: pos })),
          minPanelW,
        );
      } else {
        colSegments = [{ start: left, end: right }];
      }
    } else {
      colSegments = [{ start: left, end: right }];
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

function finalizeOutputRects(
  analysisRects: AnalysisRect[],
  width: number,
  height: number,
  origWidth: number,
  origHeight: number,
  insetPx = 0,
): { rects: CollageCutRect[]; rowCount: number } {
  const rowTolerance = Math.max(
    8,
    Math.round(lowerSliceMedian(analysisRects.map((r) => r.ah)) * 0.35),
  );
  const sorted = [...analysisRects].sort((a, b) => {
    if (Math.abs(a.ay - b.ay) > rowTolerance) {
      return a.ay - b.ay;
    }
    return a.ax - b.ax;
  });

  const scaleX = origWidth / width;
  const scaleY = origHeight / height;
  const safeInset = Math.max(0, Math.min(40, Math.round(insetPx)));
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

    const baseX = Math.max(0, Math.round(ar.ax * scaleX));
    const baseY = Math.max(0, Math.round(ar.ay * scaleY));
    const baseRight = Math.min(origWidth, Math.round((ar.ax + ar.aw) * scaleX));
    const baseBottom = Math.min(origHeight, Math.round((ar.ay + ar.ah) * scaleY));

    const insetX = baseRight - baseX > safeInset * 2 + 8 ? safeInset : 0;
    const insetY = baseBottom - baseY > safeInset * 2 + 8 ? safeInset : 0;

    const rx = baseX + insetX;
    const ry = baseY + insetY;
    const rw = Math.max(1, baseRight - insetX - rx);
    const rh = Math.max(1, baseBottom - insetY - ry);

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

  return {
    rects,
    rowCount: rects.length > 0 ? currentRow + 1 : 0,
  };
}

/**
 * Precision computer-vision collage box detector.
 * - Explicit mode (`white`, `black`, `custom`) strictly cuts ONLY on continuous full-span
 *   divider lines of that color and NEVER slices through lines inside a photo!
 * - In `auto` mode, first probes for crisp white grid lines automatically before falling back
 *   to generic gutter / touching-seam detection (unless `strictBorderOnly` is enabled).
 */
export function detectCollagePanelsFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sensitivity = 60,
  origWidth = width,
  origHeight = height,
  options?: DetectCollageOptions,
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
  const mode: CollageBorderColorMode = options?.borderColorMode ?? 'auto';
  const strictBorderOnly =
    options?.strictBorderOnly ??
    (mode === 'white' || mode === 'black' || mode === 'custom');
  const insetPx = options?.insetPx ?? 0;
  const scaleX = origWidth / width;
  const scaleY = origHeight / height;

  // Stage A: Explicit strict color border mode (White / Black / Custom Hex)
  if (mode === 'white' || mode === 'black' || mode === 'custom') {
    const targetRgb =
      mode === 'white'
        ? { r: 255, g: 255, b: 255 }
        : mode === 'black'
          ? { r: 0, g: 0, b: 0 }
          : (parseHexColorToRgb(options?.customBorderHex) ?? { r: 255, g: 255, b: 255 });

    const strictRes = detectByStrictBorderColor(
      data,
      width,
      height,
      mode,
      targetRgb,
      clampedSens,
    );
    const { rects, rowCount } = finalizeOutputRects(
      strictRes.rects,
      width,
      height,
      origWidth,
      origHeight,
      insetPx,
    );
    const labelColor =
      mode === 'white'
        ? 'garis putih'
        : mode === 'black'
          ? 'garis hitam'
          : `garis warna ${options?.customBorderHex || '#ffffff'}`;
    return {
      rects,
      outerMargins: {
        left: Math.round(strictRes.margins.left * scaleX),
        top: Math.round(strictRes.margins.top * scaleY),
        right: Math.round(strictRes.margins.right * scaleX),
        bottom: Math.round(strictRes.margins.bottom * scaleY),
      },
      horizontalLinesCount: strictRes.hLines,
      verticalLinesCount: strictRes.vLines,
      detectedBorderColor: `rgb(${targetRgb.r}, ${targetRgb.g}, ${targetRgb.b})`,
      detectionMethod: mode === 'white' ? 'white_border' : 'strict_border',
      summary:
        rects.length > 1
          ? `Presisi terkunci pada ${labelColor}: ${rects.length} kotak (${rowCount} baris) tanpa memotong bagian dalam gambar.`
          : `Tidak ditemukan ${labelColor} penuh yang jelas. Atur sensitivitas garis atau gunakan Mode Manual.`,
    };
  }

  // Stage B: Auto mode — FIRST probe for explicit crisp white divider lines automatically!
  const whiteProbe = detectByStrictBorderColor(
    data,
    width,
    height,
    'white',
    { r: 255, g: 255, b: 255 },
    clampedSens,
  );
  if (whiteProbe.rects.length > 1 && (whiteProbe.hLines > 0 || whiteProbe.vLines > 0)) {
    const { rects, rowCount } = finalizeOutputRects(
      whiteProbe.rects,
      width,
      height,
      origWidth,
      origHeight,
      insetPx,
    );
    return {
      rects,
      outerMargins: {
        left: Math.round(whiteProbe.margins.left * scaleX),
        top: Math.round(whiteProbe.margins.top * scaleY),
        right: Math.round(whiteProbe.margins.right * scaleX),
        bottom: Math.round(whiteProbe.margins.bottom * scaleY),
      },
      horizontalLinesCount: whiteProbe.hLines,
      verticalLinesCount: whiteProbe.vLines,
      detectedBorderColor: 'rgb(255, 255, 255)',
      detectionMethod: 'white_border',
      summary: `Garis putih terdeteksi otomatis: ${rects.length} kotak presisi (${rowCount} baris), garis dalam foto diabaikan.`,
    };
  }

  // Stage C: Generic uniform border / gutter detection (respecting strictBorderOnly)
  const tolerance = 4 + (clampedSens / 100) * 14;
  const corners = [
    getPixelRgb(data, width, 1, 1),
    getPixelRgb(data, width, width - 2, 1),
    getPixelRgb(data, width, 1, height - 2),
    getPixelRgb(data, width, width - 2, height - 2),
  ];
  const cornerAgreement = colorDist(corners[0], corners[3]) <= tolerance * 2;
  const borderHintColor = cornerAgreement ? corners[0] : null;

  const maxMarginY = Math.floor(height * 0.18);
  const maxMarginX = Math.floor(width * 0.18);

  let top = 0;
  while (top < maxMarginY) {
    const info = measureLineProfile(data, width, 'row', top, 0, width, tolerance, borderHintColor);
    if (!info.isUniform || !isLikelyBorderTone(info.meanColor)) break;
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
    if (!info.isUniform || !isLikelyBorderTone(info.meanColor)) break;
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
    if (!info.isUniform || !isLikelyBorderTone(info.meanColor)) break;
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
    if (!info.isUniform || !isLikelyBorderTone(info.meanColor)) break;
    right -= 1;
  }

  const contentW = Math.max(1, right - left);
  const contentH = Math.max(1, bottom - top);
  const minPanelH = Math.max(12, Math.floor(contentH * 0.032));
  const minPanelW = Math.max(12, Math.floor(contentW * 0.032));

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
    !strictBorderOnly,
  );

  const { rects, rowCount } = finalizeOutputRects(
    primary.rects,
    width,
    height,
    origWidth,
    origHeight,
    insetPx,
  );

  const detectedBorderColor = borderHintColor
    ? `rgb(${Math.round(borderHintColor.r)}, ${Math.round(borderHintColor.g)}, ${Math.round(borderHintColor.b)})`
    : null;

  const detectionMethod: CollageDetectionResult['detectionMethod'] =
    rects.length <= 1 ? 'single' : primary.usedSeams ? 'seams' : 'gutters';

  const summary =
    rects.length > 1
      ? `Otomatis terdeteksi & dipotong menjadi ${rects.length} panel (${rowCount} baris).`
      : `Terdeteksi 1 panel penuh. Pilih "Garis Putih" jika berbatas putih, atau gunakan Mode Manual.`;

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
