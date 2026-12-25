import type { SubtitleStyle } from '../types/studio';

export interface SubtitleBoxLayout {
  lines: string[];
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  fontSizePx: number;
  lineHeightPx: number;
  paddingX: number;
  paddingY: number;
  textX: number;
}

export interface TextMeasurer {
  measureWidth: (text: string) => number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  xPercent: 50,
  yPercent: 84,
  fontSize: 38,
  fontFamily: 'Plus Jakarta Sans, system-ui, sans-serif',
  textColor: '#FFFFFF',
  bgColor: '#0A0D14',
  bgOpacity: 0.72,
  outlineColor: '#000000',
  outlineWidth: 3,
  align: 'center',
  boxWidthPercent: 86,
};

/**
 * Computes wrapped subtitle lines and strictly clamped bounding box inside canvasWidth x canvasHeight.
 * Ensures subtitles NEVER clip or leave the video boundaries.
 */
export function computeSubtitleLayout(
  text: string,
  style: SubtitleStyle,
  canvasWidth: number,
  canvasHeight: number,
  measurer: TextMeasurer,
): SubtitleBoxLayout | null {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  const shortSide = Math.min(canvasWidth, canvasHeight);
  const scaleFactor = shortSide / 720;
  const fontSizePx = Math.max(14, Math.round(style.fontSize * scaleFactor));
  const lineHeightPx = Math.round(fontSizePx * 1.32);
  const paddingX = Math.round(fontSizePx * 0.6);
  const paddingY = Math.round(fontSizePx * 0.42);
  const safeEdgeMargin = Math.max(12, Math.round(shortSide * 0.025));

  const maxAllowedBoxWidth = Math.max(80, canvasWidth - safeEdgeMargin * 2);
  const targetBoxWidth = Math.min(
    maxAllowedBoxWidth,
    Math.max(120, Math.round((canvasWidth * Math.min(96, Math.max(35, style.boxWidthPercent))) / 100)),
  );
  const maxTextWidth = Math.max(40, targetBoxWidth - paddingX * 2);

  const lines = wrapWordsToWidth(cleaned, maxTextWidth, measurer);
  let widestLine = 0;
  for (const line of lines) {
    widestLine = Math.max(widestLine, measurer.measureWidth(line));
  }

  const boxWidth = Math.min(
    maxAllowedBoxWidth,
    Math.max(Math.min(targetBoxWidth, widestLine + paddingX * 2), Math.min(targetBoxWidth, 120)),
  );
  const boxHeight = Math.min(
    canvasHeight - safeEdgeMargin * 2,
    lines.length * lineHeightPx + paddingY * 2,
  );

  // Desired center position from percentages
  const desiredCenterX = (canvasWidth * Math.min(100, Math.max(0, style.xPercent))) / 100;
  const desiredCenterY = (canvasHeight * Math.min(100, Math.max(0, style.yPercent))) / 100;

  // Strictly clamp inside canvas bounds with safeEdgeMargin
  const minX = safeEdgeMargin;
  const maxX = Math.max(minX, canvasWidth - safeEdgeMargin - boxWidth);
  const boxX = Math.min(maxX, Math.max(minX, Math.round(desiredCenterX - boxWidth / 2)));

  const minY = safeEdgeMargin;
  const maxY = Math.max(minY, canvasHeight - safeEdgeMargin - boxHeight);
  const boxY = Math.min(maxY, Math.max(minY, Math.round(desiredCenterY - boxHeight / 2)));

  let textX = boxX + boxWidth / 2;
  if (style.align === 'left') {
    textX = boxX + paddingX;
  } else if (style.align === 'right') {
    textX = boxX + boxWidth - paddingX;
  }

  return {
    lines,
    boxX,
    boxY,
    boxWidth,
    boxHeight,
    fontSizePx,
    lineHeightPx,
    paddingX,
    paddingY,
    textX,
  };
}

export function wrapWordsToWidth(
  text: string,
  maxWidth: number,
  measurer: TextMeasurer,
): string[] {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measurer.measureWidth(candidate) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
      }
      // If a single long token exceeds maxWidth, keep it intact or break gracefully
      if (measurer.measureWidth(word) > maxWidth && word.length > 8) {
        let sub = '';
        for (const ch of word) {
          if (measurer.measureWidth(sub + ch) <= maxWidth) {
            sub += ch;
          } else {
            if (sub) lines.push(sub);
            sub = ch;
          }
        }
        current = sub;
      } else {
        current = word;
      }
    }
  }

  if (current) {
    lines.push(current);
  }

  return lines;
}
