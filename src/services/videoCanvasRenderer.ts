import type { SceneItem, SubtitleStyle } from '../types/studio';
import { computeMotionTransformAtTime, type ComputedMotionFrame } from '../utils/motionMath';
import { drawSubtitleOnCanvas } from './subtitleRenderer';

export interface SceneRenderOptions {
  scene: SceneItem;
  sceneNumber: number;
  image: HTMLImageElement | null;
  defaultSubtitleStyle: SubtitleStyle;
  elapsedSec: number;
  canvasWidth: number;
  canvasHeight: number;
  showSubtitle?: boolean;
  /** Disable fade-in on the opening exported scene so video thumbnails (frame 0) are never black. */
  fadeInEnabled?: boolean;
}

export interface RenderedImageGeometry {
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  effectiveScale: number;
  alpha: number;
  motion: ComputedMotionFrame;
}

export function resolveSceneSubtitleStyle(
  defaultStyle: SubtitleStyle,
  scene: SceneItem,
): SubtitleStyle {
  return {
    ...defaultStyle,
    ...(scene.subtitleStyleOverride ?? {}),
  };
}

/**
 * Renders a complete frame (backdrop + animated image motion + transition + subtitle)
 * identically for live preview and video export.
 */
export function renderSceneFrame(
  ctx: CanvasRenderingContext2D,
  options: SceneRenderOptions,
): {
  subtitleRect: { boxX: number; boxY: number; boxWidth: number; boxHeight: number } | null;
  imageGeometry: RenderedImageGeometry;
} {
  const {
    scene,
    sceneNumber,
    image,
    defaultSubtitleStyle,
    elapsedSec,
    canvasWidth,
    canvasHeight,
  } = options;

  const duration = Math.max(0.5, scene.durationSec);
  const progress = Math.max(0, Math.min(1, elapsedSec / duration));
  const transDur = Math.min(duration * 0.45, Math.max(0.15, scene.transitionDurationSec));

  // Clear background
  ctx.save();
  ctx.fillStyle = '#07090F';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // Compute transition alpha & optional extra transition zoom
  let alpha = 1;
  let transitionScale = 1;

  if (scene.transition === 'fade') {
    const useFadeIn = options.fadeInEnabled !== false;
    if (useFadeIn && elapsedSec < transDur) {
      alpha = Math.max(0, Math.min(1, elapsedSec / transDur));
    } else if (elapsedSec > duration - transDur) {
      alpha = Math.max(0, Math.min(1, (duration - elapsedSec) / transDur));
    }
  } else if (scene.transition === 'zoom_in') {
    transitionScale = 1 + 0.08 * progress;
  } else if (scene.transition === 'zoom_out') {
    transitionScale = 1.08 - 0.08 * progress;
  }

  // Compute per-scene camera/image motion (Zoom, Pan H/V, Diagonal, Cinematic, Auto, or None)
  const motion = computeMotionTransformAtTime(scene, sceneNumber, elapsedSec);

  ctx.globalAlpha = alpha;

  const iw = image ? image.naturalWidth || image.width || canvasWidth : canvasWidth;
  const ih = image ? image.naturalHeight || image.height || canvasHeight : canvasHeight;
  const baseScale =
    scene.imageFit === 'contain'
      ? Math.min(canvasWidth / iw, canvasHeight / ih)
      : Math.max(canvasWidth / iw, canvasHeight / ih);

  const effectiveScale = baseScale * scene.imageScale * motion.scale * transitionScale;
  const drawW = iw * effectiveScale;
  const drawH = ih * effectiveScale;

  const totalOffsetXPct = scene.imageOffsetX + motion.offsetX;
  const totalOffsetYPct = scene.imageOffsetY + motion.offsetY;
  const offsetX = (totalOffsetXPct / 100) * canvasWidth;
  const offsetY = (totalOffsetYPct / 100) * canvasHeight;

  const drawX = (canvasWidth - drawW) / 2 + offsetX;
  const drawY = (canvasHeight - drawH) / 2 + offsetY;

  if (image && (image.naturalWidth || image.width) > 0) {
    ctx.drawImage(image, drawX, drawY, drawW, drawH);
  } else {
    // Clean animated studio placeholder when scene has no image assigned yet
    const grad = ctx.createLinearGradient(0, 0, canvasWidth, canvasHeight);
    grad.addColorStop(0, '#121826');
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    ctx.save();
    ctx.translate(canvasWidth / 2 + offsetX, canvasHeight / 2 + offsetY);
    ctx.scale(motion.scale * transitionScale, motion.scale * transitionScale);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.font = `700 ${Math.round(Math.min(canvasWidth, canvasHeight) * 0.055)}px Plus Jakarta Sans, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Adegan ${sceneNumber}`, 0, -canvasHeight * 0.05);

    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = `500 ${Math.round(Math.min(canvasWidth, canvasHeight) * 0.028)}px Plus Jakarta Sans, system-ui, sans-serif`;
    ctx.fillText('Belum ada gambar terpasang', 0, canvasHeight * 0.02);
    ctx.restore();
  }

  ctx.restore();

  // Render subtitle directly into the frame when enabled
  const shouldShowSub = options.showSubtitle !== false;
  const mergedStyle = resolveSceneSubtitleStyle(defaultSubtitleStyle, scene);
  const subText = shouldShowSub
    ? scene.subtitleText.trim() || scene.narrationText.trim()
    : '';
  const subtitleRect = drawSubtitleOnCanvas(ctx, subText, mergedStyle, canvasWidth, canvasHeight);

  return {
    subtitleRect,
    imageGeometry: {
      drawX,
      drawY,
      drawW,
      drawH,
      effectiveScale,
      alpha,
      motion,
    },
  };
}
