import type { CutPanelItem, SceneItem } from '../types/studio';
import { createId } from './format';
import { createDefaultSceneMotionFields } from './motionMath';

export const MIN_AUTO_SCENE_COUNT = 1;
export const MAX_AUTO_SCENE_COUNT = 60;

export function clampSceneCount(count: number): number {
  if (!Number.isFinite(count)) return MIN_AUTO_SCENE_COUNT;
  return Math.max(MIN_AUTO_SCENE_COUNT, Math.min(MAX_AUTO_SCENE_COUNT, Math.round(count)));
}

/**
 * Resizes the project's scene list to an exact target count so prompts and stories
 * can be cut/distributed into any desired number of scenes while preserving existing
 * scene media and mapping any cut collage panels sequentially.
 */
export function resizeScenesToCount(
  existingScenes: SceneItem[],
  cutPanels: CutPanelItem[],
  targetCount: number,
): SceneItem[] {
  const safeCount = clampSceneCount(targetCount);
  const templateScene = existingScenes[0];
  const existingImageScenes = existingScenes.filter((s) => Boolean(s.imageBlobId));

  const nextScenes: SceneItem[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const existing = existingScenes[i];
    const panel = cutPanels[i];
    if (existing) {
      const fallbackImage =
        !existing.imageBlobId && panel
          ? panel.blobId
          : existing.imageBlobId;
      const fallbackImageName =
        !existing.imageBlobId && panel
          ? `Panel ${i + 1}`
          : existing.imageName;
      nextScenes.push({
        ...existing,
        order: i,
        imageBlobId: fallbackImage ?? null,
        imageName: fallbackImageName ?? null,
      });
      continue;
    }

    const cyclicExistingImg =
      existingImageScenes.length > 0
        ? existingImageScenes[i % existingImageScenes.length]
        : null;

    nextScenes.push({
      id: createId('scene'),
      order: i,
      narrationText: '',
      subtitleText: '',
      imageBlobId: panel?.blobId ?? cyclicExistingImg?.imageBlobId ?? null,
      imageName: panel ? `Panel ${i + 1}` : (cyclicExistingImg?.imageName ?? null),
      imageScale: templateScene?.imageScale ?? 1,
      imageOffsetX: templateScene?.imageOffsetX ?? 0,
      imageOffsetY: templateScene?.imageOffsetY ?? 0,
      imageFit: templateScene?.imageFit ?? 'cover',
      ...createDefaultSceneMotionFields(i + 1),
      audioBlobId: null,
      audioName: null,
      audioDurationSec: null,
      audioVolume: templateScene?.audioVolume ?? 1,
      durationSec: 4,
      transition: templateScene?.transition ?? 'fade',
      transitionDurationSec: templateScene?.transitionDurationSec ?? 0.6,
      subtitleStyleOverride: templateScene?.subtitleStyleOverride,
    });
  }

  return nextScenes;
}
