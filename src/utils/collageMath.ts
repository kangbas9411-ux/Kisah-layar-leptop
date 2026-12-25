import type { CollageGridConfig } from '../types/studio';

export interface CropRect {
  index: number;
  row: number;
  col: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes exact pixel crop rectangles for a collage image based on rows, columns,
 * outer margin, and inter-panel gap.
 */
export function computeCollageCropRects(
  imageWidth: number,
  imageHeight: number,
  config: CollageGridConfig,
): CropRect[] {
  const rows = Math.max(1, Math.min(12, Math.floor(config.rows)));
  const cols = Math.max(1, Math.min(12, Math.floor(config.cols)));
  const margin = Math.max(0, config.outerMarginPx);
  const gap = Math.max(0, config.gapPx);

  const usableWidth = Math.max(1, imageWidth - margin * 2 - gap * (cols - 1));
  const usableHeight = Math.max(1, imageHeight - margin * 2 - gap * (rows - 1));

  const cellWidth = usableWidth / cols;
  const cellHeight = usableHeight / rows;

  const rects: CropRect[] = [];
  let index = 0;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = Math.round(margin + c * (cellWidth + gap));
      const y = Math.round(margin + r * (cellHeight + gap));
      const w = Math.max(1, Math.round(cellWidth));
      const h = Math.max(1, Math.round(cellHeight));

      rects.push({
        index,
        row: r,
        col: c,
        x: Math.min(imageWidth - 1, x),
        y: Math.min(imageHeight - 1, y),
        width: Math.min(imageWidth - Math.min(imageWidth - 1, x), w),
        height: Math.min(imageHeight - Math.min(imageHeight - 1, y), h),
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
 * - Prefers exact factor pairs (rows × cols === targetCount) matching the image aspect ratio.
 * - For counts with no balanced factor pair (e.g. 7, 11, 13, 19), distributes pieces evenly across rows.
 */
export function computeCollageRectsByCount(
  imageWidth: number,
  imageHeight: number,
  targetCount: number,
  options?: { outerMarginPx?: number; gapPx?: number },
): CollageCountLayoutResult {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));
  const count = Math.max(1, Math.min(100, Math.round(targetCount) || 1));
  const margin = Math.max(0, options?.outerMarginPx ?? 0);
  const gap = Math.max(0, options?.gapPx ?? 0);

  if (count === 1) {
    const rects = computeCollageCropRects(safeW, safeH, {
      rows: 1,
      cols: 1,
      outerMarginPx: margin,
      gapPx: 0,
    });
    return { rects, rows: 1, cols: 1, exactGrid: true, rowCounts: [1] };
  }

  const imgRatio = safeW / safeH;

  // Evaluate exact factor pairs first so common counts like 4, 6, 9, 12, 16, 20, 25, 30
  // produce clean uniform grids (e.g. 30 -> 5×6 or 6×5 depending on image orientation).
  let bestExact: { rows: number; cols: number; score: number } | null = null;
  for (let r = 1; r <= count; r += 1) {
    if (count % r !== 0) continue;
    const c = count / r;
    const cellAspect = (safeW / c) / (safeH / r);
    const aspectPenalty = Math.abs(Math.log(Math.max(0.05, cellAspect)));
    // Mildly penalize extreme 1×N / N×1 strips when a balanced 2D factor pair exists
    const stripPenalty = (r === 1 || c === 1) && count >= 6 ? 0.65 : 0;
    const score = aspectPenalty + stripPenalty;
    if (!bestExact || score < bestExact.score) {
      bestExact = { rows: r, cols: c, score };
    }
  }

  // If best exact pair is reasonably balanced (not an awkward 1×N strip), use exact rows × cols grid
  const isCleanExact =
    bestExact !== null &&
    (count < 6 || (bestExact.rows > 1 && bestExact.cols > 1) || bestExact.score < 0.75);

  if (bestExact && isCleanExact) {
    const { rows, cols } = bestExact;
    const usableW = Math.max(1, safeW - margin * 2 - gap * (cols - 1));
    const usableH = Math.max(1, safeH - margin * 2 - gap * (rows - 1));
    const cellW = usableW / cols;
    const cellH = usableH / rows;
    const rects: CropRect[] = [];
    let index = 0;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x = Math.min(safeW - 1, Math.round(margin + c * (cellW + gap)));
        const y = Math.min(safeH - 1, Math.round(margin + r * (cellH + gap)));
        const xEnd =
          c === cols - 1
            ? Math.min(safeW, safeW - margin)
            : Math.min(safeW, Math.round(margin + c * (cellW + gap) + cellW));
        const yEnd =
          r === rows - 1
            ? Math.min(safeH, safeH - margin)
            : Math.min(safeH, Math.round(margin + r * (cellH + gap) + cellH));

        rects.push({
          index,
          row: r,
          col: c,
          x,
          y,
          width: Math.max(1, Math.min(safeW - x, xEnd - x)),
          height: Math.max(1, Math.min(safeH - y, yEnd - y)),
        });
        index += 1;
      }
    }

    return {
      rects,
      rows,
      cols,
      exactGrid: true,
      rowCounts: Array(rows).fill(cols),
    };
  }

  // Fallback for prime/irregular counts (e.g. 7, 11, 13, 29):
  // distribute pieces as evenly as possible across balanced rows.
  const idealRows = Math.max(1, Math.min(count, Math.round(Math.sqrt(count / Math.max(0.2, imgRatio)))));
  const candidateRowSet = new Set<number>([
    Math.max(1, idealRows - 1),
    idealRows,
    Math.min(count, idealRows + 1),
  ]);

  let bestRows = idealRows;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const r of candidateRowSet) {
    const avgCols = count / r;
    const cellAspect = (safeW / avgCols) / (safeH / r);
    const score = Math.abs(Math.log(Math.max(0.05, cellAspect)));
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

  const usableH = Math.max(1, safeH - margin * 2 - gap * (bestRows - 1));
  const cellH = usableH / bestRows;
  const rects: CropRect[] = [];
  let index = 0;

  for (let r = 0; r < bestRows; r += 1) {
    const colsInRow = rowCounts[r];
    const usableW = Math.max(1, safeW - margin * 2 - gap * (colsInRow - 1));
    const cellW = usableW / colsInRow;
    const y = Math.min(safeH - 1, Math.round(margin + r * (cellH + gap)));
    const yEnd =
      r === bestRows - 1
        ? Math.min(safeH, safeH - margin)
        : Math.min(safeH, Math.round(margin + r * (cellH + gap) + cellH));

    for (let c = 0; c < colsInRow; c += 1) {
      const x = Math.min(safeW - 1, Math.round(margin + c * (cellW + gap)));
      const xEnd =
        c === colsInRow - 1
          ? Math.min(safeW, safeW - margin)
          : Math.min(safeW, Math.round(margin + c * (cellW + gap) + cellW));

      rects.push({
        index,
        row: r,
        col: c,
        x,
        y,
        width: Math.max(1, Math.min(safeW - x, xEnd - x)),
        height: Math.max(1, Math.min(safeH - y, yEnd - y)),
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
