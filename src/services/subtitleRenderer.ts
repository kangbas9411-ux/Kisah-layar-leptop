import type { SubtitleStyle } from '../types/studio';
import { computeSubtitleLayout } from '../utils/subtitleLayout';

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '').trim();
  let r = 10;
  let g = 13;
  let b = 20;
  if (cleaned.length === 3) {
    r = parseInt(cleaned[0] + cleaned[0], 16) || 0;
    g = parseInt(cleaned[1] + cleaned[1], 16) || 0;
    b = parseInt(cleaned[2] + cleaned[2], 16) || 0;
  } else if (cleaned.length >= 6) {
    r = parseInt(cleaned.slice(0, 2), 16) || 0;
    g = parseInt(cleaned.slice(2, 4), 16) || 0;
    b = parseInt(cleaned.slice(4, 6), 16) || 0;
  }
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export function drawSubtitleOnCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  style: SubtitleStyle,
  canvasWidth: number,
  canvasHeight: number,
): { boxX: number; boxY: number; boxWidth: number; boxHeight: number } | null {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  const shortSide = Math.min(canvasWidth, canvasHeight);
  const scaleFactor = shortSide / 720;
  const approxFontSize = Math.max(14, Math.round(style.fontSize * scaleFactor));

  ctx.save();
  ctx.font = `700 ${approxFontSize}px ${style.fontFamily}`;

  const layout = computeSubtitleLayout(cleaned, style, canvasWidth, canvasHeight, {
    measureWidth: (t) => ctx.measureText(t).width,
  });

  if (!layout) {
    ctx.restore();
    return null;
  }

  ctx.font = `700 ${layout.fontSizePx}px ${style.fontFamily}`;

  // Background box
  if (style.bgOpacity > 0.01) {
    ctx.fillStyle = hexToRgba(style.bgColor, style.bgOpacity);
    drawRoundedRect(
      ctx,
      layout.boxX,
      layout.boxY,
      layout.boxWidth,
      layout.boxHeight,
      Math.round(layout.fontSizePx * 0.32),
    );
    ctx.fill();
  }

  ctx.textBaseline = 'middle';
  ctx.textAlign = style.align;

  const outlinePx = Math.max(0, Math.round(style.outlineWidth * scaleFactor));
  if (outlinePx > 0) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = outlinePx * 2;
    ctx.strokeStyle = style.outlineColor;
  }
  ctx.fillStyle = style.textColor;

  for (let i = 0; i < layout.lines.length; i += 1) {
    const lineY = layout.boxY + layout.paddingY + layout.lineHeightPx * (i + 0.5);
    if (outlinePx > 0) {
      ctx.strokeText(layout.lines[i], layout.textX, lineY);
    }
    ctx.fillText(layout.lines[i], layout.textX, lineY);
  }

  ctx.restore();

  return {
    boxX: layout.boxX,
    boxY: layout.boxY,
    boxWidth: layout.boxWidth,
    boxHeight: layout.boxHeight,
  };
}
