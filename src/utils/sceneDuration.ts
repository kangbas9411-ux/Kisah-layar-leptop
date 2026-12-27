import type { SceneItem } from '../types/studio';

const MIN_SCENE_DURATION_SEC = 2.0;
const MAX_SCENE_DURATION_SEC = 60.0;
const AUDIO_TAIL_BUFFER_SEC = 0.35;
const INDONESIAN_BASE_WORDS_PER_SEC = 2.35;

/**
 * Estimates realistic Indonesian spoken narration duration from text and speech rate,
 * including natural breathing pauses after sentence and clause punctuation.
 */
export function estimateNarrationDurationSec(
  rawText: string,
  speechRate = 1.0,
): number {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return 3.0;

  const words = clean.split(' ').filter(Boolean).length;
  const sentencePauses = (clean.match(/[.!?]+/g) ?? []).length;
  const clausePauses = (clean.match(/[,;:]+/g) ?? []).length;
  const safeRate = Math.max(0.65, Math.min(1.6, Number.isFinite(speechRate) ? speechRate : 1.0));

  const spokenSec = words / (INDONESIAN_BASE_WORDS_PER_SEC * safeRate);
  const pauseSec = sentencePauses * 0.32 + clausePauses * 0.16;
  const total = spokenSec + pauseSec + AUDIO_TAIL_BUFFER_SEC;

  return Math.max(
    MIN_SCENE_DURATION_SEC,
    Math.min(MAX_SCENE_DURATION_SEC, Number(total.toFixed(1))),
  );
}

/**
 * Guarantees a scene always stays visible until its narration audio finishes reading.
 */
export function resolveEffectiveSceneDurationSec(
  scene: Pick<SceneItem, 'durationSec' | 'audioDurationSec' | 'narrationText' | 'subtitleText'>,
  actualAudioBufferDurationSec?: number | null,
  speechRate = 1.0,
): number {
  const savedDur = Number.isFinite(scene.durationSec) && scene.durationSec > 0 ? scene.durationSec : 0;
  const knownAudioDur =
    actualAudioBufferDurationSec && Number.isFinite(actualAudioBufferDurationSec) && actualAudioBufferDurationSec > 0
      ? actualAudioBufferDurationSec
      : scene.audioDurationSec && Number.isFinite(scene.audioDurationSec) && scene.audioDurationSec > 0
        ? scene.audioDurationSec
        : 0;

  if (knownAudioDur > 0) {
    const minForAudio = Number((knownAudioDur + AUDIO_TAIL_BUFFER_SEC).toFixed(1));
    return Math.max(0.5, Math.max(savedDur, minForAudio));
  }

  if (savedDur > 0) {
    return Math.max(0.5, savedDur);
  }

  const text = (scene.narrationText || scene.subtitleText || '').trim();
  if (text) {
    return estimateNarrationDurationSec(text, speechRate);
  }

  return 3.0;
}

/**
 * Fits every scene's durationSec precisely to its narration audio duration
 * (or estimated Indonesian speaking duration when audio has not been generated yet).
 */
export function applySmartDurationsToScenes(
  scenes: SceneItem[],
  speechRate = 1.0,
): { scenes: SceneItem[]; adjustedCount: number; totalDurationSec: number } {
  let adjustedCount = 0;
  let totalDurationSec = 0;

  const updated = scenes.map((sc) => {
    const text = (sc.narrationText || sc.subtitleText || '').trim();
    let targetDur: number;

    if (sc.audioDurationSec && Number.isFinite(sc.audioDurationSec) && sc.audioDurationSec > 0) {
      targetDur = Math.max(
        MIN_SCENE_DURATION_SEC,
        Math.min(MAX_SCENE_DURATION_SEC, Number((sc.audioDurationSec + AUDIO_TAIL_BUFFER_SEC).toFixed(1))),
      );
    } else if (text) {
      targetDur = estimateNarrationDurationSec(text, speechRate);
    } else {
      targetDur = Math.max(MIN_SCENE_DURATION_SEC, Number((sc.durationSec || 3.0).toFixed(1)));
    }

    if (Math.abs((sc.durationSec || 0) - targetDur) >= 0.1) {
      adjustedCount += 1;
    }
    totalDurationSec += targetDur;
    return {
      ...sc,
      durationSec: targetDur,
    };
  });

  return {
    scenes: updated,
    adjustedCount,
    totalDurationSec: Number(totalDurationSec.toFixed(1)),
  };
}
