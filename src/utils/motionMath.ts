import type { MotionType, SceneItem } from '../types/studio';

export interface MotionEndpoints {
  startScale: number;
  startX: number;
  startY: number;
  endScale: number;
  endX: number;
  endY: number;
}

export interface ComputedMotionFrame {
  scale: number;
  offsetX: number;
  offsetY: number;
  resolvedMotionType: Exclude<MotionType, 'auto'>;
}

export const MOTION_OPTIONS: Array<{ id: MotionType; label: string; description: string }> = [
  {
    id: 'auto',
    label: 'Gerak Otomatis (Variasi Antaradegan)',
    description: 'Bergantian secara otomatis antaradegan agar video terasa dinamis.',
  },
  {
    id: 'zoom_in',
    label: 'Zoom In (Mendekat)',
    description: 'Kamera mendekat perlahan menuju fokus gambar.',
  },
  {
    id: 'zoom_out',
    label: 'Zoom Out (Menjauh)',
    description: 'Kamera menjauh perlahan untuk menampilkan keseluruhan gambar.',
  },
  {
    id: 'pan_horizontal',
    label: 'Geser Kiri ↔ Kanan',
    description: 'Kamera menyapu gambar secara horizontal dari kiri ke kanan atau sebaliknya.',
  },
  {
    id: 'pan_vertical',
    label: 'Geser Atas ↕ Bawah',
    description: 'Kamera bergerak vertikal menyusuri gambar dari atas ke bawah atau sebaliknya.',
  },
  {
    id: 'diagonal',
    label: 'Gerakan Diagonal',
    description: 'Kombinasi pergeseran diagonal dan perubahan skala yang halus.',
  },
  {
    id: 'cinematic',
    label: 'Gerakan Kamera Sinematik',
    description: 'Kurva gerak sinematik dengan zoom halus dan pergeseran kamera melengkung.',
  },
  {
    id: 'none',
    label: 'Tanpa Gerakan',
    description: 'Gambar diam pada posisi dan skala dasar tanpa animasi gerak.',
  },
];

const AUTO_SEQUENCE: Array<Exclude<MotionType, 'auto' | 'none'>> = [
  'cinematic',
  'zoom_in',
  'pan_horizontal',
  'zoom_out',
  'diagonal',
  'pan_vertical',
];

export function resolveEffectiveMotionType(
  motionType: MotionType | undefined,
  sceneNumber: number,
): Exclude<MotionType, 'auto'> {
  if (!motionType || motionType === 'auto') {
    const idx = Math.max(0, sceneNumber - 1) % AUTO_SEQUENCE.length;
    return AUTO_SEQUENCE[idx];
  }
  return motionType;
}

export function getPresetMotionEndpoints(
  motionType: MotionType,
  sceneNumber = 1,
): MotionEndpoints {
  const resolved = resolveEffectiveMotionType(motionType, sceneNumber);
  const reverse = sceneNumber % 2 === 0;

  switch (resolved) {
    case 'zoom_in':
      return { startScale: 1.0, startX: 0, startY: 0, endScale: 1.08, endX: 0, endY: 0 };
    case 'zoom_out':
      return { startScale: 1.08, startX: 0, startY: 0, endScale: 1.0, endX: 0, endY: 0 };
    case 'pan_horizontal':
      return reverse
        ? { startScale: 1.08, startX: 3.5, startY: 0, endScale: 1.08, endX: -3.5, endY: 0 }
        : { startScale: 1.08, startX: -3.5, startY: 0, endScale: 1.08, endX: 3.5, endY: 0 };
    case 'pan_vertical':
      return reverse
        ? { startScale: 1.08, startX: 0, startY: 3.5, endScale: 1.08, endX: 0, endY: -3.5 }
        : { startScale: 1.08, startX: 0, startY: -3.5, endScale: 1.08, endX: 0, endY: 3.5 };
    case 'diagonal':
      return reverse
        ? { startScale: 1.04, startX: 2.5, startY: -2.5, endScale: 1.1, endX: -2.5, endY: 2.5 }
        : { startScale: 1.04, startX: -2.5, startY: -2.5, endScale: 1.1, endX: 2.5, endY: 2.5 };
    case 'cinematic':
      return reverse
        ? { startScale: 1.02, startX: 2, startY: 1.5, endScale: 1.08, endX: -2, endY: -1.5 }
        : { startScale: 1.01, startX: -2, startY: 1.5, endScale: 1.07, endX: 2, endY: -1.5 };
    case 'none':
      return { startScale: 1.0, startX: 0, startY: 0, endScale: 1.0, endX: 0, endY: 0 };
  }
}

export function createDefaultSceneMotionFields(sceneNumber = 1): Pick<
  SceneItem,
  | 'motionType'
  | 'motionSpeed'
  | 'motionStartScale'
  | 'motionStartX'
  | 'motionStartY'
  | 'motionEndScale'
  | 'motionEndX'
  | 'motionEndY'
> {
  const preset = getPresetMotionEndpoints('auto', sceneNumber);
  return {
    motionType: 'auto',
    motionSpeed: 1,
    motionStartScale: preset.startScale,
    motionStartX: preset.startX,
    motionStartY: preset.startY,
    motionEndScale: preset.endScale,
    motionEndX: preset.endX,
    motionEndY: preset.endY,
  };
}

export function normalizeSceneDefaults(scene: SceneItem, index: number): SceneItem {
  const defaults = createDefaultSceneMotionFields(index + 1);
  return {
    ...scene,
    motionType: scene.motionType ?? defaults.motionType,
    motionSpeed: Number.isFinite(scene.motionSpeed) ? scene.motionSpeed : defaults.motionSpeed,
    motionStartScale: Number.isFinite(scene.motionStartScale)
      ? scene.motionStartScale
      : defaults.motionStartScale,
    motionStartX: Number.isFinite(scene.motionStartX) ? scene.motionStartX : defaults.motionStartX,
    motionStartY: Number.isFinite(scene.motionStartY) ? scene.motionStartY : defaults.motionStartY,
    motionEndScale: Number.isFinite(scene.motionEndScale)
      ? scene.motionEndScale
      : defaults.motionEndScale,
    motionEndX: Number.isFinite(scene.motionEndX) ? scene.motionEndX : defaults.motionEndX,
    motionEndY: Number.isFinite(scene.motionEndY) ? scene.motionEndY : defaults.motionEndY,
  };
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

/**
 * Computes interpolated image scale & offset (%) at a given elapsedSec inside a scene.
 * Identically drives live Canvas preview and exported video frames.
 */
export function computeMotionTransformAtTime(
  scene: SceneItem,
  sceneNumber: number,
  elapsedSec: number,
): ComputedMotionFrame {
  const resolved = resolveEffectiveMotionType(scene.motionType, sceneNumber);
  if (resolved === 'none') {
    return {
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      resolvedMotionType: 'none',
    };
  }

  const duration = Math.max(0.5, scene.durationSec);
  const speed = Math.max(0.4, Math.min(2.5, scene.motionSpeed || 1));
  const rawT = Math.max(0, Math.min(1, elapsedSec / duration));
  const spedT = Math.max(0, Math.min(1, rawT * speed));
  const eased = easeInOutSine(spedT);

  // If motionType is 'auto', use the alternating preset endpoints for this sceneNumber
  // unless user specifically customized motionType to a manual preset.
  const endpoints: MotionEndpoints =
    scene.motionType === 'auto'
      ? getPresetMotionEndpoints('auto', sceneNumber)
      : {
          startScale: scene.motionStartScale,
          startX: scene.motionStartX,
          startY: scene.motionStartY,
          endScale: scene.motionEndScale,
          endX: scene.motionEndX,
          endY: scene.motionEndY,
        };

  let scale = endpoints.startScale + (endpoints.endScale - endpoints.startScale) * eased;
  let offsetX = endpoints.startX + (endpoints.endX - endpoints.startX) * eased;
  let offsetY = endpoints.startY + (endpoints.endY - endpoints.startY) * eased;

  // Cinematic camera adds a gentle curved arc on top of start -> end travel
  if (resolved === 'cinematic') {
    const arc = Math.sin(spedT * Math.PI);
    offsetX += arc * 0.8;
    offsetY -= arc * 0.6;
    scale += arc * 0.012;
  }

  // Ensure enough overscan when panning in cover mode so edges never show dark gaps
  const requiredOverscan = 1 + (Math.abs(offsetX) + Math.abs(offsetY)) / 100;
  if (scene.imageFit === 'cover' && scale < requiredOverscan) {
    scale = requiredOverscan;
  }

  return {
    scale,
    offsetX,
    offsetY,
    resolvedMotionType: resolved,
  };
}

export function getMotionLabel(motionType: MotionType, sceneNumber = 1): string {
  if (motionType === 'auto') {
    const resolved = resolveEffectiveMotionType('auto', sceneNumber);
    const subLabel = MOTION_OPTIONS.find((m) => m.id === resolved)?.label ?? resolved;
    return `Otomatis (${subLabel.split(' ')[0]} ${subLabel.split(' ')[1] || ''})`.trim();
  }
  return MOTION_OPTIONS.find((m) => m.id === motionType)?.label ?? motionType;
}
