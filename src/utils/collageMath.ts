import type { CollageCellRatioPreset, CollageGridConfig } from '../types/studio';

export interface CropRect {
  index: number;
  row: number;
  col: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function resolveCellTargetAspect(
  preset?: CollageCellRatioPreset,
  customW?: number,
  customH?: number,
): number | null {
  switch (preset) {
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '640x450':
      return 640 / 450;
    case 'custom':
      if (
        typeof customW === 'number' &&
        typeof customH === 'number' &&
        customW > 0 &&
        customH > 0
      ) {
        return customW / customH;
      }
      return null;
    default:
      return null;
  }
}

export function resolveCellOutputDimensions(
  config: CollageGridConfig,
): { width: number; height: number } | null {
  if (!config.lockOutputSize) return null;
  switch (config.targetCellRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '4:3':
      return { width: 960, height: 720 };
    case '640x450':
      return { width: 640, height: 450 };
    case 'custom':
      if (
        typeof config.targetCellWidth === 'number' &&
        typeof config.targetCellHeight === 'number' &&
        config.targetCellWidth >= 32 &&
        config.targetCellHeight >= 32
      ) {
        return {
          width: Math.min(4096, Math.round(config.targetCellWidth)),
          height: Math.min(4096, Math.round(config.targetCellHeight)),
        };
      }
      return null;
    default:
      return null;
  }
}

export function formatAspectRatioLabel(width: number, height: number): string {
  if (width <= 0 || height <= 0) return '-';
  const ratio = width / height;
  if (Math.abs(ratio - 16 / 9) < 0.04) return '16:9';
  if (Math.abs(ratio - 9 / 16) < 0.03) return '9:16';
  if (Math.abs(ratio - 1) < 0.04) return '1:1';
  if (Math.abs(ratio - 4 / 3) < 0.04) return '4:3';
  if (Math.abs(ratio - 640 / 450) < 0.03) return '640×450';
  return `${ratio.toFixed(2)}:1`;
}

/**
 * Computes mathematically exact pixel crop rectangles using start/end edge rounding
 * (eliminating cumulative rounding drift across columns & rows!).
 * Supports independent X/Y outer margins, X/Y inter-panel gaps, and inner inset trim.
 */
export function computeCollageCropRects(
  imageWidth: number,
  imageHeight: number,
  config: CollageGridConfig,
): CropRect[] {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));
  const rows = Math.max(1, Math.min(20, Math.floor(config.rows)));
  const cols = Math.max(1, Math.min(20, Math.floor(config.cols)));
  const marginX = Math.max(0, config.outerMarginX ?? config.outerMarginPx);
  const marginY = Math.max(0, config.outerMarginY ?? config.outerMarginPx);
  const gapX = Math.max(0, config.gapX ?? config.gapPx);
  const gapY = Math.max(0, config.gapY ?? config.gapPx);
  const inset = Math.max(0, Math.round(config.insetPx ?? 0));

  const usableWidth = Math.max(1, safeW - marginX * 2 - gapX * (cols - 1));
  const usableHeight = Math.max(1, safeH - marginY * 2 - gapY * (rows - 1));

  const cellWidth = usableWidth / cols;
  const cellHeight = usableHeight / rows;

  const rects: CropRect[] = [];
  let index = 0;

  for (let r = 0; r < rows; r += 1) {
    const rawYStart = marginY + r * (cellHeight + gapY);
    const rawYEnd = r === rows - 1 ? safeH - marginY : rawYStart + cellHeight;
    const yBase = Math.max(0, Math.min(safeH - 1, Math.round(rawYStart)));
    const yEndBase = Math.max(yBase + 1, Math.min(safeH, Math.round(rawYEnd)));
    const applyInsetY = yEndBase - yBase > inset * 2 + 8 ? inset : 0;
    const y = yBase + applyInsetY;
    const height = Math.max(1, yEndBase - applyInsetY - y);

    for (let c = 0; c < cols; c += 1) {
      const rawXStart = marginX + c * (cellWidth + gapX);
      const rawXEnd = c === cols - 1 ? safeW - marginX : rawXStart + cellWidth;
      const xBase = Math.max(0, Math.min(safeW - 1, Math.round(rawXStart)));
      const xEndBase = Math.max(xBase + 1, Math.min(safeW, Math.round(rawXEnd)));
      const applyInsetX = xEndBase - xBase > inset * 2 + 8 ? inset : 0;
      const x = xBase + applyInsetX;
      const width = Math.max(1, xEndBase - applyInsetX - x);

      rects.push({
        index,
        row: r,
        col: c,
        x,
        y,
        width,
        height,
      });
      index += 1;
    }
  }

  return rects;
}

export interface CollageCountLayoutResult {
  rects: CropRect[];
  rows: number;
  cols: number;
  exactGrid: boolean;
  rowCounts: number[];
}

/**
 * Computes exactly `targetCount` balanced crop rectangles for a collage image.
 * - Matches `targetCellAspect` (e.g. 16:9 or 640×450) when specified so grid orientation
 *   picks the mathematically accurate rows × cols pair!
 * - Zero cumulative rounding drift across adjacent panel edges.
 */
export function computeCollageRectsByCount(
  imageWidth: number,
  imageHeight: number,
  targetCount: number,
  options?: {
    outerMarginPx?: number;
    gapPx?: number;
    outerMarginX?: number;
    outerMarginY?: number;
    gapX?: number;
    gapY?: number;
    insetPx?: number;
    targetCellAspect?: number | null;
  },
): CollageCountLayoutResult {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));
  const count = Math.max(1, Math.min(100, Math.round(targetCount) || 1));
  const marginX = Math.max(0, options?.outerMarginX ?? options?.outerMarginPx ?? 0);
  const marginY = Math.max(0, options?.outerMarginY ?? options?.outerMarginPx ?? 0);
  const gapX = Math.max(0, options?.gapX ?? options?.gapPx ?? 0);
  const gapY = Math.max(0, options?.gapY ?? options?.gapPx ?? 0);
  const inset = Math.max(0, Math.round(options?.insetPx ?? 0));
  const desiredAspect =
    options?.targetCellAspect && options.targetCellAspect > 0
      ? options.targetCellAspect
      : 1;

  if (count === 1) {
    const rects = computeCollageCropRects(safeW, safeH, {
      rows: 1,
      cols: 1,
      outerMarginPx: 0,
      gapPx: 0,
      outerMarginX: marginX,
      outerMarginY: marginY,
      gapX: 0,
      gapY: 0,
      insetPx: inset,
    });
    return { rects, rows: 1, cols: 1, exactGrid: true, rowCounts: [1] };
  }

  const usableWAll = Math.max(1, safeW - marginX * 2);
  const usableHAll = Math.max(1, safeH - marginY * 2);
  const imgRatio = usableWAll / usableHAll;

  let bestExact: { rows: number; cols: number; score: number } | null = null;
  for (let r = 1; r <= count; r += 1) {
    if (count % r !== 0) continue;
    const c = count / r;
    const cellW = Math.max(1, (usableWAll - gapX * (c - 1)) / c);
    const cellH = Math.max(1, (usableHAll - gapY * (r - 1)) / r);
    const cellAspect = cellW / cellH;
    const aspectPenalty = Math.abs(Math.log(Math.max(0.05, cellAspect / desiredAspect)));
    const stripPenalty =
      !options?.targetCellAspect && (r === 1 || c === 1) && count >= 6 ? 0.65 : 0;
    const score = aspectPenalty + stripPenalty;
    if (!bestExact || score < bestExact.score) {
      bestExact = { rows: r, cols: c, score };
    }
  }

  const isCleanExact =
    bestExact !== null &&
    (count < 6 ||
      Boolean(options?.targetCellAspect) ||
      (bestExact.rows > 1 && bestExact.cols > 1) ||
      bestExact.score < 0.75);

  if (bestExact && isCleanExact) {
    const rects = computeCollageCropRects(safeW, safeH, {
      rows: bestExact.rows,
      cols: bestExact.cols,
      outerMarginPx: 0,
      gapPx: 0,
      outerMarginX: marginX,
      outerMarginY: marginY,
      gapX,
      gapY,
      insetPx: inset,
    });
    return {
      rects,
      rows: bestExact.rows,
      cols: bestExact.cols,
      exactGrid: true,
      rowCounts: Array(bestExact.rows).fill(bestExact.cols),
    };
  }

  const idealRows = Math.max(
    1,
    Math.min(count, Math.round(Math.sqrt((count * desiredAspect) / Math.max(0.1, imgRatio)))),
  );
  const candidateRowSet = new Set<number>([
    Math.max(1, idealRows - 1),
    idealRows,
    Math.min(count, idealRows + 1),
  ]);

  let bestRows = idealRows;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const r of candidateRowSet) {
    const avgCols = count / r;
    const cellAspect = (usableWAll / avgCols) / (usableHAll / r);
    const score = Math.abs(Math.log(Math.max(0.05, cellAspect / desiredAspect)));
    if (score < bestScore) {
      bestScore = score;
      bestRows = r;
    }
  }

  const baseCols = Math.floor(count / bestRows);
  const extra = count % bestRows;
  const rowCounts: number[] = [];
  for (let r = 0; r < bestRows; r += 1) {
    rowCounts.push(r < extra ? baseCols + 1 : baseCols);
  }

  const usableH = Math.max(1, safeH - marginY * 2 - gapY * (bestRows - 1));
  const cellH = usableH / bestRows;
  const rects: CropRect[] = [];
  let index = 0;

  for (let r = 0; r < bestRows; r += 1) {
    const colsInRow = rowCounts[r];
    const usableW = Math.max(1, safeW - marginX * 2 - gapX * (colsInRow - 1));
    const cellW = usableW / colsInRow;
    const rawY = marginY + r * (cellH + gapY);
    const rawYEnd = r === bestRows - 1 ? safeH - marginY : rawY + cellH;
    const yBase = Math.max(0, Math.min(safeH - 1, Math.round(rawY)));
    const yEndBase = Math.max(yBase + 1, Math.min(safeH, Math.round(rawYEnd)));
    const applyInsetY = yEndBase - yBase > inset * 2 + 8 ? inset : 0;
    const y = yBase + applyInsetY;
    const height = Math.max(1, yEndBase - applyInsetY - y);

    for (let c = 0; c < colsInRow; c += 1) {
      const rawX = marginX + c * (cellW + gapX);
      const rawXEnd = c === colsInRow - 1 ? safeW - marginX : rawX + cellW;
      const xBase = Math.max(0, Math.min(safeW - 1, Math.round(rawX)));
      const xEndBase = Math.max(xBase + 1, Math.min(safeW, Math.round(rawXEnd)));
      const applyInsetX = xEndBase - xBase > inset * 2 + 8 ? inset : 0;
      const x = xBase + applyInsetX;
      const width = Math.max(1, xEndBase - applyInsetX - x);

      rects.push({
        index,
        row: r,
        col: c,
        x,
        y,
        width,
        height,
      });
      index += 1;
    }
  }

  return {
    rects,
    rows: bestRows,
    cols: Math.max(...rowCounts),
    exactGrid: false,
    rowCounts,
  };
}

export interface TemplateBoxSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  rows: number;
  cols: number;
  gapX: number;
  gapY: number;
  maxBoxes?: number;
}

/**
 * Picks the cleanest rows × cols grid for a requested box count and image aspect ratio.
 */
export function suggestGridDimensionsForCount(
  imageWidth: number,
  imageHeight: number,
  count: number,
  targetCellAspect?: number | null,
): { rows: number; cols: number } {
  const safeCount = Math.max(1, Math.min(100, Math.round(count) || 1));
  const safeW = Math.max(1, imageWidth);
  const safeH = Math.max(1, imageHeight);
  const desiredAspect = targetCellAspect && targetCellAspect > 0 ? targetCellAspect : 1;

  let best: { rows: number; cols: number; score: number } | null = null;
  for (let r = 1; r <= safeCount; r += 1) {
    const c = Math.ceil(safeCount / r);
    const cellW = safeW / c;
    const cellH = safeH / r;
    const cellAspect = cellW / cellH;
    const aspectPenalty = Math.abs(Math.log(Math.max(0.05, cellAspect / desiredAspect)));
    const emptySlots = r * c - safeCount;
    const wastePenalty = emptySlots * 0.35;
    const stripPenalty = !targetCellAspect && (r === 1 || c === 1) && safeCount >= 6 ? 0.65 : 0;
    const score = aspectPenalty + wastePenalty + stripPenalty;
    if (!best || score < best.score) {
      best = { rows: r, cols: c, score };
    }
  }
  return best ? { rows: best.rows, cols: best.cols } : { rows: 1, cols: safeCount };
}

/**
 * Replicates ONE user-positioned reference box (`x, y, width, height`) across a
 * `rows × cols` grid with exact `gapX` / `gapY` spacing (zero cumulative drift!).
 * Every output box keeps the exact same width & height unless clamped by image bounds.
 */
export function replicateTemplateBoxAcrossGrid(
  imageWidth: number,
  imageHeight: number,
  spec: TemplateBoxSpec,
): CropRect[] {
  const safeImgW = Math.max(1, Math.round(imageWidth));
  const safeImgH = Math.max(1, Math.round(imageHeight));
  const rows = Math.max(1, Math.min(20, Math.floor(spec.rows)));
  const cols = Math.max(1, Math.min(20, Math.floor(spec.cols)));
  const totalLimit =
    typeof spec.maxBoxes === 'number' && spec.maxBoxes >= 1
      ? Math.min(rows * cols, Math.floor(spec.maxBoxes))
      : rows * cols;

  const baseW = Math.max(8, Math.min(safeImgW, Math.round(spec.width)));
  const baseH = Math.max(8, Math.min(safeImgH, Math.round(spec.height)));
  const startX = Math.max(0, Math.min(safeImgW - 1, Math.round(spec.x)));
  const startY = Math.max(0, Math.min(safeImgH - 1, Math.round(spec.y)));
  const gapX = Number.isFinite(spec.gapX) ? spec.gapX : 0;
  const gapY = Number.isFinite(spec.gapY) ? spec.gapY : 0;

  const rects: CropRect[] = [];
  let index = 0;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (index >= totalLimit) return rects;
      const rawX = Math.round(startX + c * (baseW + gapX));
      const rawY = Math.round(startY + r * (baseH + gapY));
      const clampedX = Math.max(0, Math.min(safeImgW - 1, rawX));
      const clampedY = Math.max(0, Math.min(safeImgH - 1, rawY));
      const clampedW = Math.max(1, Math.min(baseW, safeImgW - clampedX));
      const clampedH = Math.max(1, Math.min(baseH, safeImgH - clampedY));

      rects.push({
        index,
        row: r,
        col: c,
        x: clampedX,
        y: clampedY,
        width: clampedW,
        height: clampedH,
      });
      index += 1;
    }
  }

  return rects;
}

