import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectCollagePanelsFromImageData } from '../src/utils/collageDetector';
import {
  computeCollageCropRects,
  computeCollageRectsByCount,
  inferGridCountFromBox,
  inferTemplateFromDetectedRects,
  replicateTemplateBoxAcrossGrid,
  resolveCellOutputDimensions,
  resolveCellTargetAspect,
  suggestGridDimensionsForCount,
} from '../src/utils/collageMath';
import {
  base64ToBlob,
  blobToBase64,
  formatFullVideoFileName,
  formatSceneFileName,
  getVideoDimensions,
  normalizeFileMimeType,
} from '../src/utils/format';
import {
  computeMotionTransformAtTime,
  createDefaultSceneMotionFields,
  getPresetMotionEndpoints,
} from '../src/utils/motionMath';
import { splitStoryText } from '../src/utils/storySplitter';
import { clampSceneCount, resizeScenesToCount } from '../src/utils/sceneResize';
import { computeSubtitleLayout, DEFAULT_SUBTITLE_STYLE } from '../src/utils/subtitleLayout';
import {
  createEmptyProject,
  deleteGeneratedVideoFromDb,
  deleteProjectFromDb,
  duplicateProjectInDb,
  getMediaBlobFromDb,
  listGeneratedVideosFromDb,
  listProjectsFromDb,
  loadProjectFromDb,
  makeFullVideoStorageId,
  makeSceneVideoStorageId,
  saveGeneratedVideoToDb,
  saveMediaBlobToDb,
  saveProjectToDb,
} from '../src/services/projectDb';
import { getSynthesizedMusicWavBlob } from '../src/services/musicSynthService';
import { detectAudioFormatBadge } from '../src/services/audioService';
import { resamplePcm16Mono, wrapPcm16AsWavBytes } from '../src/services/webTtsService';
import { splitIndonesianTextForTts } from '../worker/ttsHandler';
import {
  applySmartDurationsToScenes,
  estimateNarrationDurationSec,
  resolveEffectiveSceneDurationSec,
} from '../src/utils/sceneDuration';
import {
  connectYouTubeTokenWeb,
  disconnectYouTubeAccountWeb,
  formatScheduledPublishIso,
  getWebOAuthRedirectConfig,
  selectYouTubeAccountWeb,
  validateScheduledPublishTime,
} from '../src/services/webSocialService';
import { DEFAULT_SOCIAL_STATUS } from '../src/services/aiStudioBridge';
import { parseVisionAssignmentsJson } from '../src/services/smartSceneMatcher';
import { INDONESIAN_VOICE_PRESETS } from '../src/utils/indonesianVoices';
import { renderSceneFrame } from '../src/services/videoCanvasRenderer';
import {
  checkVideoExportCapability,
  exportFullMergedVideo,
  exportSeparateSceneVideos,
  exportSingleSceneVideo,
} from '../src/services/videoExportService';
import {
  deriveThumbnailHook,
  getThumbnailDimensions,
  splitHookLinesForImpact,
  wrapThumbnailLines,
} from '../src/services/autoThumbnailService';
import {
  patchMp4DurationBytes,
  patchWebmDurationBytes,
} from '../src/services/videoDurationFixer';
import {
  getSyncStatusLabel,
  resolveProjectConflict,
  sanitizeProjectForCloud,
} from '../src/services/cloudSyncService';
import {
  deriveSmartHookHeadline,
  deriveSmartStoryTitle,
  generateLocalAutoNarration,
  generateLocalYouTubeSeo,
  isDefaultPlaceholderTitle,
} from '../src/utils/localStudioFallback';
import {
  extractCleanApiErrorMessage,
  isTrustedUploadLocation,
} from '../src/services/webSocialService';

interface RecordedDrawCall {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

function createInstrumentedCanvasContext() {
  const drawImageCalls: RecordedDrawCall[] = [];
  const fillTextCalls: string[] = [];

  const ctx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    lineJoin: 'round',
    miterLimit: 2,
    lineWidth: 1,
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    createLinearGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
    measureText: vi.fn((text: string) => ({ width: text.length * 14 })),
    drawImage: vi.fn((_img: unknown, dx: number, dy: number, dw: number, dh: number) => {
      drawImageCalls.push({ dx, dy, dw, dh });
    }),
    strokeText: vi.fn(),
    fillText: vi.fn((text: string) => {
      fillTextCalls.push(text);
    }),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawImageCalls,
    fillTextCalls,
  };
}

describe('Pembagian Cerita Otomatis (storySplitter)', () => {
  const sampleStory =
    'Matahari mulai terbenam di balik bukit hijau.\n\nNelayan tua itu mengayuh perahunya perlahan menuju dermaga! Apakah badai akan segera tiba? Dia tetap tenang.';

  it('membagi berdasarkan paragraf sambil menjaga urutan dan tanda baca', () => {
    const parts = splitStoryText(sampleStory, 'paragraph');
    expect(parts).toHaveLength(2);
    expect(parts[0]).toBe('Matahari mulai terbenam di balik bukit hijau.');
    expect(parts[1]).toContain('Apakah badai akan segera tiba?');
  });

  it('membagi berdasarkan kalimat tanpa kehilangan tanda baca', () => {
    const parts = splitStoryText(sampleStory, 'sentence');
    expect(parts).toEqual([
      'Matahari mulai terbenam di balik bukit hijau.',
      'Nelayan tua itu mengayuh perahunya perlahan menuju dermaga!',
      'Apakah badai akan segera tiba?',
      'Dia tetap tenang.',
    ]);
  });

  it('membagi berdasarkan batas karakter tanpa memotong kata secara sembarangan', () => {
    const parts = splitStoryText(sampleStory, 'chars', 60);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(60);
    }
    const rejoined = parts.join(' ').replace(/\s+/g, ' ');
    expect(rejoined).toContain('Matahari mulai terbenam di balik bukit hijau.');
    expect(rejoined).toContain('Dia tetap tenang.');
  });
});

describe('Perhitungan Grid Kolase (collageMath)', () => {
  it('menghitung kotak potong sesuai baris, kolom, margin, dan jarak panel', () => {
    const rects = computeCollageCropRects(1000, 1000, {
      rows: 2,
      cols: 3,
      outerMarginPx: 20,
      gapPx: 10,
    });
    expect(rects).toHaveLength(6);
    expect(rects[0].x).toBe(20);
    expect(rects[0].y).toBe(20);
    for (const r of rects) {
      expect(r.x + r.width).toBeLessThanOrEqual(1000);
      expect(r.y + r.height).toBeLessThanOrEqual(1000);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
    }
  });

  it('memotong kolase menjadi jumlah potongan persis (misal 30 bagian, 7 bagian, dan rasio potret/lanskap)', () => {
    const portrait30 = computeCollageRectsByCount(1080, 1920, 30);
    expect(portrait30.rects).toHaveLength(30);
    expect(portrait30.exactGrid).toBe(true);
    expect(portrait30.rows * portrait30.cols).toBe(30);
    expect(portrait30.rows).toBeGreaterThan(portrait30.cols);
    for (const r of portrait30.rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(1080);
      expect(r.y + r.height).toBeLessThanOrEqual(1920);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
    }

    const landscape30 = computeCollageRectsByCount(1920, 1080, 30);
    expect(landscape30.rects).toHaveLength(30);
    expect(landscape30.exactGrid).toBe(true);
    expect(landscape30.cols).toBeGreaterThan(landscape30.rows);

    const prime7 = computeCollageRectsByCount(1000, 1000, 7);
    expect(prime7.rects).toHaveLength(7);
    expect(prime7.exactGrid).toBe(false);
    expect(prime7.rowCounts.reduce((a, b) => a + b, 0)).toBe(7);

    const single = computeCollageRectsByCount(800, 600, 1);
    expect(single.rects).toHaveLength(1);
  });
});

describe('Deteksi Garis & Panel Kolase Otomatis (collageDetector)', () => {
  function createSyntheticBuffer(
    width: number,
    height: number,
    bg: [number, number, number],
  ): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = bg[0];
      data[i * 4 + 1] = bg[1];
      data[i * 4 + 2] = bg[2];
      data[i * 4 + 3] = 255;
    }
    return data;
  }

  function paintTexturedPanel(
    data: Uint8ClampedArray,
    width: number,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    seed: number,
  ) {
    for (let y = ry; y < ry + rh; y += 1) {
      for (let x = rx; x < rx + rw; x += 1) {
        const idx = (y * width + x) * 4;
        data[idx] = (x * 7 + y * 3 + seed * 41) % 210;
        data[idx + 1] = (x * 11 + y * 5 + seed * 29) % 210;
        data[idx + 2] = (x * 5 + y * 13 + seed * 53) % 210;
        data[idx + 3] = 255;
      }
    }
  }

  it('mendeteksi 4 panel pada kolase 2x2 dengan margin luar dan celah putih otomatis', () => {
    const W = 400;
    const H = 400;
    const data = createSyntheticBuffer(W, H, [255, 255, 255]);
    // Margin luar 20px, celah tengah 16px -> panel ukuran 172x172
    paintTexturedPanel(data, W, 20, 20, 172, 172, 1);
    paintTexturedPanel(data, W, 208, 20, 172, 172, 2);
    paintTexturedPanel(data, W, 20, 208, 172, 172, 3);
    paintTexturedPanel(data, W, 208, 208, 172, 172, 4);

    const res = detectCollagePanelsFromImageData(data, W, H, 60);
    expect(res.rects).toHaveLength(4);
    expect(res.outerMargins).toEqual({ left: 20, top: 20, right: 20, bottom: 20 });
    expect(res.rects[0].x).toBe(20);
    expect(res.rects[0].y).toBe(20);
    expect(res.rects[0].width).toBe(172);
    expect(res.rects[0].height).toBe(172);
    expect(res.rects[3].x).toBe(208);
    expect(res.rects[3].y).toBe(208);
  });

  it('mendeteksi 6 panel pada kolase 3x2 dengan garis pemisah hitam tipis', () => {
    const W = 306;
    const H = 202;
    const data = createSyntheticBuffer(W, H, [0, 0, 0]);
    // 2 baris, 3 kolom, garis pemisah hitam 2px di tengah tanpa margin luar
    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        paintTexturedPanel(data, W, c * 102, r * 102, 100, 100, r * 3 + c + 1);
      }
    }

    const res = detectCollagePanelsFromImageData(data, W, H, 50);
    expect(res.rects).toHaveLength(6);
    expect(res.rects[0].width).toBe(100);
    expect(res.rects[0].height).toBe(100);
    expect(res.rects[5].x).toBe(204);
    expect(res.rects[5].y).toBe(102);
  });

  it('mendeteksi tata letak komik tidak seragam (2 panel di atas + 3 panel di bawah)', () => {
    const W = 400;
    const H = 300;
    const data = createSyntheticBuffer(W, H, [255, 255, 255]);
    // Baris 1: 2 panel lebar
    paintTexturedPanel(data, W, 16, 16, 176, 126, 1);
    paintTexturedPanel(data, W, 208, 16, 176, 126, 2);
    // Baris 2: 3 panel
    paintTexturedPanel(data, W, 16, 158, 112, 126, 3);
    paintTexturedPanel(data, W, 144, 158, 112, 126, 4);
    paintTexturedPanel(data, W, 272, 158, 112, 126, 5);

    const res = detectCollagePanelsFromImageData(data, W, H, 60);
    expect(res.rects).toHaveLength(5);
    expect(res.rects.filter((r) => r.row === 0)).toHaveLength(2);
    expect(res.rects.filter((r) => r.row === 1)).toHaveLength(3);
  });

  it('menangani gambar tanpa garis pemisah dengan aman (mengembalikan 1 panel penuh)', () => {
    const W = 200;
    const H = 200;
    const data = createSyntheticBuffer(W, H, [0, 0, 0]);
    paintTexturedPanel(data, W, 0, 0, W, H, 9);

    const res = detectCollagePanelsFromImageData(data, W, H, 60);
    expect(res.rects).toHaveLength(1);
    expect(res.rects[0].width).toBe(200);
    expect(res.rects[0].height).toBe(200);
  });

  it('mendeteksi 25 panel pada kolase 5x5 tanpa garis jarak (borderless touching panels)', () => {
    const W = 500;
    const H = 500;
    const data = createSyntheticBuffer(W, H, [0, 0, 0]);
    for (let r = 0; r < 5; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        const panelSeed = r * 5 + c + 1;
        const baseR = ((panelSeed * 53) % 180) + 40;
        const baseG = ((panelSeed * 97) % 180) + 40;
        const baseB = ((panelSeed * 131) % 180) + 40;
        for (let y = r * 100; y < (r + 1) * 100; y += 1) {
          for (let x = c * 100; x < (c + 1) * 100; x += 1) {
            const idx = (y * W + x) * 4;
            // Subtle variation inside panel so it is not a uniform gutter
            data[idx] = Math.min(255, baseR + ((x + y) % 18));
            data[idx + 1] = Math.min(255, baseG + ((x * 2 + y) % 18));
            data[idx + 2] = Math.min(255, baseB + ((x + y * 2) % 18));
            data[idx + 3] = 255;
          }
        }
      }
    }

    const res = detectCollagePanelsFromImageData(data, W, H, 60);
    expect(res.rects).toHaveLength(25);
    expect(res.detectionMethod).toBe('seams');
  });

  it('mendeteksi tepat 30 panel (6x5) dan 50 panel (10x5) pada kolase padat bergaris putih tipis', () => {
    // Uji 30 panel (6 baris x 5 kolom, garis putih tipis 2px)
    const w30 = 512;
    const h30 = 614;
    const data30 = createSyntheticBuffer(w30, h30, [252, 252, 252]);
    for (let r = 0; r < 6; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        paintTexturedPanel(data30, w30, c * 102 + 2, r * 102 + 2, 100, 100, r * 5 + c + 10);
      }
    }
    const res30 = detectCollagePanelsFromImageData(data30, w30, h30, 60);
    expect(res30.rects).toHaveLength(30);

    // Uji 50 panel (10 baris x 5 kolom, garis putih tipis 2px, tinggi sel < 9% tinggi total)
    const w50 = 512;
    const h50 = 1022;
    const data50 = createSyntheticBuffer(w50, h50, [250, 250, 250]);
    for (let r = 0; r < 10; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        paintTexturedPanel(data50, w50, c * 102 + 2, r * 102 + 2, 100, 100, r * 5 + c + 1);
      }
    }
    const res50 = detectCollagePanelsFromImageData(data50, w50, h50, 60);
    expect(res50.rects).toHaveLength(50);
  });

  it('memecah blok besar dengan garis tipis anti-aliasing/kompresi JPEG agar tidak menyisakan gabungan multi-kotak', () => {
    // 4 baris x 3 kolom = 12 kotak, dengan baris atas memiliki garis tipis 1px sedikit tercampur warna foto
    const W = 604;
    const H = 606;
    const data = createSyntheticBuffer(W, H, [255, 255, 255]);
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        paintTexturedPanel(data, W, c * 201 + 1, r * 151 + 1, 199, 149, r * 3 + c + 5);
      }
    }
    // Simulasikan garis tipis di baris tengah antara baris 1 dan 2 sedikit kotor/anti-aliased (~20% piksel tercampur)
    for (let x = 0; x < W; x += 1) {
      const idx = (302 * W + x) * 4;
      if (x % 5 === 0) {
        data[idx] = 165;
        data[idx + 1] = 175;
        data[idx + 2] = 185;
      } else {
        data[idx] = 248;
        data[idx + 1] = 248;
        data[idx + 2] = 248;
      }
    }

    const res = detectCollagePanelsFromImageData(data, W, H, 60);
    expect(res.rects).toHaveLength(12);
    for (const r of res.rects) {
      expect(r.width).toBeLessThan(240);
      expect(r.height).toBeLessThan(190);
    }
  });
});

describe('Animasi Gerakan Gambar per Adegan (motionMath & renderSceneFrame)', () => {
  const baseScene = {
    ...createEmptyProject('Uji Gerak').scenes[0],
    durationSec: 4,
    subtitleText: 'Ini adalah subtitle uji adegan.',
    narrationText: 'Ini adalah subtitle uji adegan.',
  };

  it('mengubah skala/posisi pada semua mode gerakan aktif dan diam pada mode none', () => {
    const modes = [
      'zoom_in',
      'zoom_out',
      'pan_horizontal',
      'pan_vertical',
      'diagonal',
      'cinematic',
    ] as const;

    for (const mode of modes) {
      const preset = getPresetMotionEndpoints(mode, 1);
      const scene = {
        ...baseScene,
        motionType: mode,
        motionStartScale: preset.startScale,
        motionStartX: preset.startX,
        motionStartY: preset.startY,
        motionEndScale: preset.endScale,
        motionEndX: preset.endX,
        motionEndY: preset.endY,
      };
      const t0 = computeMotionTransformAtTime(scene, 1, 0);
      const tEnd = computeMotionTransformAtTime(scene, 1, 4);
      const changed =
        Math.abs(t0.scale - tEnd.scale) > 0.01 ||
        Math.abs(t0.offsetX - tEnd.offsetX) > 1 ||
        Math.abs(t0.offsetY - tEnd.offsetY) > 1;
      expect(changed).toBe(true);
    }

    const staticScene = { ...baseScene, motionType: 'none' as const };
    const s0 = computeMotionTransformAtTime(staticScene, 1, 0);
    const sEnd = computeMotionTransformAtTime(staticScene, 1, 4);
    expect(s0).toEqual(sEnd);
    expect(s0.scale).toBe(1);
    expect(s0.offsetX).toBe(0);
    expect(s0.offsetY).toBe(0);
  });

  it('memvariasikan gerakan antaradegan pada mode otomatis', () => {
    const types = [1, 2, 3, 4, 5, 6].map(
      (num) => computeMotionTransformAtTime({ ...baseScene, motionType: 'auto' }, num, 1).resolvedMotionType,
    );
    expect(new Set(types).size).toBe(6);
  });

  it('merender gambar contoh dengan posisi/skala berubah serta subtitle pada Canvas', () => {
    const sampleImg = { naturalWidth: 800, naturalHeight: 800, width: 800, height: 800 } as HTMLImageElement;
    const { ctx, drawImageCalls, fillTextCalls } = createInstrumentedCanvasContext();
    const preset = getPresetMotionEndpoints('diagonal', 1);
    const scene = {
      ...baseScene,
      motionType: 'diagonal' as const,
      motionStartScale: preset.startScale,
      motionStartX: preset.startX,
      motionStartY: preset.startY,
      motionEndScale: preset.endScale,
      motionEndX: preset.endX,
      motionEndY: preset.endY,
    };

    const frameStart = renderSceneFrame(ctx, {
      scene,
      sceneNumber: 1,
      image: sampleImg,
      defaultSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
      elapsedSec: 0,
      canvasWidth: 720,
      canvasHeight: 1280,
    });
    const frameEnd = renderSceneFrame(ctx, {
      scene,
      sceneNumber: 1,
      image: sampleImg,
      defaultSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
      elapsedSec: 4,
      canvasWidth: 720,
      canvasHeight: 1280,
    });

    expect(drawImageCalls).toHaveLength(2);
    expect(drawImageCalls[0].dx).not.toBeCloseTo(drawImageCalls[1].dx, 1);
    expect(drawImageCalls[0].dw).not.toBeCloseTo(drawImageCalls[1].dw, 1);
    expect(frameStart.imageGeometry.motion.scale).toBeLessThan(frameEnd.imageGeometry.motion.scale);
    expect(fillTextCalls.join(' ')).toContain('Ini adalah subtitle uji adegan.');
  });
});

describe('Tata Letak & Batas Subtitle (subtitleLayout)', () => {
  const measurer = {
    measureWidth: (t: string) => t.length * 16,
  };

  it('menjaga subtitle selalu di dalam batas video walau digeser ke tepi ekstrem', () => {
    const layout = computeSubtitleLayout(
      'Ini adalah kalimat subtitle yang cukup panjang untuk diuji pembungkusan barisnya.',
      { ...DEFAULT_SUBTITLE_STYLE, xPercent: 0, yPercent: 100 },
      720,
      1280,
      measurer,
    );
    expect(layout).not.toBeNull();
    if (!layout) return;
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.boxX).toBeGreaterThanOrEqual(12);
    expect(layout.boxX + layout.boxWidth).toBeLessThanOrEqual(720 - 12);
    expect(layout.boxY).toBeGreaterThanOrEqual(12);
    expect(layout.boxY + layout.boxHeight).toBeLessThanOrEqual(1280 - 12);
  });
});

describe('Penyimpanan Proyek IndexedDB (projectDb)', () => {
  it('menyimpan, memuat, menduplikasi beserta blob media, dan menghapus proyek', async () => {
    const proj = createEmptyProject('Proyek Uji');
    proj.rawStory = 'Paragraf satu.\n\nParagraf dua.';
    const blob = new Blob(['data-gambar-uji'], { type: 'image/png' });
    await saveMediaBlobToDb({
      id: 'blob_test_1',
      projectId: proj.id,
      kind: 'scene_image',
      mimeType: 'image/png',
      name: 'uji.png',
      size: blob.size,
      blob,
      createdAt: Date.now(),
    });
    proj.scenes[0].imageBlobId = 'blob_test_1';
    await saveProjectToDb(proj);

    const loaded = await loadProjectFromDb(proj.id);
    expect(loaded?.name).toBe('Proyek Uji');
    expect(loaded?.scenes[0].imageBlobId).toBe('blob_test_1');
    expect(loaded?.scenes[0].motionType).toBe('auto');

    const duplicated = await duplicateProjectInDb(proj.id, 'Salinan Uji');
    expect(duplicated.id).not.toBe(proj.id);
    expect(duplicated.name).toBe('Salinan Uji');
    expect(duplicated.scenes[0].imageBlobId).not.toBe('blob_test_1');
    const clonedBlob = await getMediaBlobFromDb(duplicated.scenes[0].imageBlobId!);
    expect(clonedBlob).not.toBeNull();

    await deleteProjectFromDb(proj.id);
    await deleteProjectFromDb(duplicated.id);
    const remaining = await listProjectsFromDb();
    expect(remaining.find((p) => p.id === proj.id)).toBeUndefined();
  });

  it('menyimpan video hasil generate di Galeri secara permanen sampai dihapus manual', async () => {
    const proj = createEmptyProject('Proyek Galeri Permanen');
    await saveProjectToDb(proj);

    const fullId = makeFullVideoStorageId(proj.id, '9:16');
    const scene1Id = makeSceneVideoStorageId(proj.id, 1);
    const fullBlob = new Blob(['FULL_MP4_BYTES'], { type: 'video/mp4' });
    const sceneBlob = new Blob(['SCENE_1_MP4_BYTES'], { type: 'video/mp4' });

    await saveGeneratedVideoToDb({
      id: fullId,
      projectId: proj.id,
      kind: 'full',
      aspectRatio: '9:16',
      isActiveFull: true,
      fileName: 'KisahLayar_Full_Video.mp4',
      mimeType: 'video/mp4',
      extension: 'mp4',
      blob: fullBlob,
      sizeBytes: fullBlob.size,
      durationSec: 12.5,
      createdAt: Date.now(),
    });

    await saveGeneratedVideoToDb({
      id: scene1Id,
      projectId: proj.id,
      kind: 'scene',
      sceneNumber: 1,
      fileName: 'KisahLayar_Adegan_001.mp4',
      mimeType: 'video/mp4',
      extension: 'mp4',
      blob: sceneBlob,
      sizeBytes: sceneBlob.size,
      durationSec: 4.0,
      createdAt: Date.now(),
    });

    const loadedVideos = await listGeneratedVideosFromDb(proj.id);
    expect(loadedVideos).toHaveLength(2);
    expect(loadedVideos.find((v) => v.id === fullId)?.fileName).toBe('KisahLayar_Full_Video.mp4');
    expect(loadedVideos.find((v) => v.id === scene1Id)?.sceneNumber).toBe(1);

    await deleteGeneratedVideoFromDb(scene1Id);
    const afterManualDelete = await listGeneratedVideosFromDb(proj.id);
    expect(afterManualDelete).toHaveLength(1);
    expect(afterManualDelete[0].id).toBe(fullId);

    await deleteProjectFromDb(proj.id);
    const afterProjectDelete = await listGeneratedVideosFromDb(proj.id);
    expect(afterProjectDelete).toHaveLength(0);
  });
});

describe('Ekspor Video Per Adegan, Full Video, Video Terpisah, Audio, Subtitle & Deteksi MP4/WebM', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalMediaStream = globalThis.MediaStream;
  const originalUrlCreate = URL.createObjectURL;
  const originalUrlRevoke = URL.revokeObjectURL;
  const originalImage = globalThis.Image;

  afterEach(() => {
    vi.restoreAllMocks();
    (globalThis as unknown as Record<string, unknown>).window = originalWindow;
    (globalThis as unknown as Record<string, unknown>).document = originalDocument;
    (globalThis as unknown as Record<string, unknown>).MediaRecorder = originalMediaRecorder;
    (globalThis as unknown as Record<string, unknown>).MediaStream = originalMediaStream;
    URL.createObjectURL = originalUrlCreate;
    URL.revokeObjectURL = originalUrlRevoke;
    (globalThis as unknown as Record<string, unknown>).Image = originalImage;
  });

  function setupExportTestEnvironment(mp4Supported: boolean) {
    const drawImageCalls: RecordedDrawCall[] = [];
    const fillTextCalls: string[] = [];
    const scheduledAudioSources: Array<{ when: number; duration: number; volume: number }> = [];

    const mockCtx = {
      fillStyle: '#000',
      strokeStyle: '#000',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      lineJoin: 'round',
      miterLimit: 2,
      lineWidth: 1,
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      arcTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      measureText: vi.fn((text: string) => ({ width: text.length * 14 })),
      drawImage: vi.fn((_img: unknown, dx: number, dy: number, dw: number, dh: number) => {
        drawImageCalls.push({ dx, dy, dw, dh });
      }),
      strokeText: vi.fn(),
      fillText: vi.fn((text: string) => {
        fillTextCalls.push(text);
      }),
    };

    const fakeTrack = { stop: vi.fn() };
    const fakeCanvas = {
      width: 720,
      height: 1280,
      getContext: vi.fn(() => mockCtx),
      captureStream: vi.fn(() => ({
        getVideoTracks: () => [fakeTrack],
        getTracks: () => [fakeTrack],
      })),
    };

    class FakeMediaStream {
      private tracks: unknown[] = [];
      addTrack(t: unknown) {
        this.tracks.push(t);
      }
      getTracks() {
        return this.tracks;
      }
    }

    class FakeAudioContext {
      state = 'running';
      currentTime = 1.0;
      async resume() {}
      async close() {}
      async decodeAudioData() {
        return { duration: 0.18 };
      }
      createMediaStreamDestination() {
        return { stream: { getAudioTracks: () => [fakeTrack] } };
      }
      createGain() {
        const gainNode = {
          gain: { value: 1 },
          connect: vi.fn(),
        };
        return gainNode;
      }
      createOscillator() {
        return { connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      }
      createBufferSource() {
        let boundVolume = 1;
        return {
          buffer: null,
          connect: vi.fn((target: { gain?: { value: number } }) => {
            if (target?.gain) boundVolume = target.gain.value;
          }),
          start: vi.fn((when: number, _offset: number, duration: number) => {
            scheduledAudioSources.push({ when, duration, volume: boundVolume });
          }),
          stop: vi.fn(),
        };
      }
    }

    class FakeMediaRecorder {
      static isTypeSupported = vi.fn((mime: string) => {
        if (mime.startsWith('video/mp4')) return mp4Supported;
        if (mime.startsWith('video/webm')) return true;
        return false;
      });
      state: 'inactive' | 'recording' = 'inactive';
      mimeType: string;
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor(_stream: unknown, opts?: { mimeType?: string }) {
        this.mimeType = opts?.mimeType || (mp4Supported ? 'video/mp4' : 'video/webm');
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        const chunk = new Blob(['FAKE_VIDEO_FRAME_STREAM_BYTES'], { type: this.mimeType });
        this.ondataavailable?.({ data: chunk });
        this.onstop?.();
      }
    }

    class FakeImage {
      naturalWidth = 800;
      naturalHeight = 800;
      width = 800;
      height = 800;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }

    (globalThis as unknown as Record<string, unknown>).document = {
      createElement: vi.fn(() => fakeCanvas),
    };
    (globalThis as unknown as Record<string, unknown>).window = {
      AudioContext: FakeAudioContext,
    };
    (globalThis as unknown as Record<string, unknown>).MediaRecorder = FakeMediaRecorder;
    (globalThis as unknown as Record<string, unknown>).MediaStream = FakeMediaStream;
    (globalThis as unknown as Record<string, unknown>).Image = FakeImage;
    URL.createObjectURL = vi.fn(() => 'blob:fake-url');
    URL.revokeObjectURL = vi.fn();

    return { drawImageCalls, fillTextCalls, scheduledAudioSources };
  }

  it('memeriksa dukungan MP4 lebih dulu dan meminta persetujuan WebM jika MP4 tidak didukung', () => {
    setupExportTestEnvironment(false);
    const capWebm = checkVideoExportCapability();
    expect(capWebm.supported).toBe(true);
    expect(capWebm.mp4Supported).toBe(false);
    expect(capWebm.preferredFormat).toBe('webm');
    expect(capWebm.requiresWebmConsent).toBe(true);

    setupExportTestEnvironment(true);
    const capMp4 = checkVideoExportCapability();
    expect(capMp4.supported).toBe(true);
    expect(capMp4.mp4Supported).toBe(true);
    expect(capMp4.preferredFormat).toBe('mp4');
    expect(capMp4.requiresWebmConsent).toBe(false);
  });

  it('mengekspor video per adegan, full video gabungan, dan video terpisah dengan gambar bergerak, audio, dan subtitle', async () => {
    const { drawImageCalls, fillTextCalls, scheduledAudioSources } =
      setupExportTestEnvironment(true);

    const project = createEmptyProject('Proyek Ekspor Uji');
    project.backgroundMusicMood = 'none';
    const imgBlob = new Blob(['sample-image-bytes'], { type: 'image/png' });
    const audioBlob = new Blob(['sample-audio-bytes'], { type: 'audio/webm' });

    await saveMediaBlobToDb({
      id: 'img_sample_1',
      projectId: project.id,
      kind: 'scene_image',
      mimeType: 'image/png',
      name: 'panel1.png',
      size: imgBlob.size,
      blob: imgBlob,
      createdAt: Date.now(),
    });
    await saveMediaBlobToDb({
      id: 'aud_sample_1',
      projectId: project.id,
      kind: 'scene_audio',
      mimeType: 'audio/webm',
      name: 'narasi1.webm',
      size: audioBlob.size,
      blob: audioBlob,
      createdAt: Date.now(),
    });

    project.scenes = [
      {
        ...project.scenes[0],
        durationSec: 0.55,
        imageBlobId: 'img_sample_1',
        audioBlobId: 'aud_sample_1',
        audioVolume: 0.85,
        narrationText: 'Narasi adegan pertama.',
        subtitleText: 'Subtitle Adegan Pertama',
        ...createDefaultSceneMotionFields(1),
        motionType: 'zoom_in',
        ...getPresetMotionEndpoints('zoom_in', 1),
      },
      {
        ...project.scenes[0],
        id: 'scene_2',
        order: 1,
        durationSec: 0.55,
        imageBlobId: 'img_sample_1',
        audioBlobId: 'aud_sample_1',
        audioVolume: 0.7,
        narrationText: 'Narasi adegan kedua.',
        subtitleText: 'Subtitle Adegan Kedua',
        motionType: 'pan_horizontal',
        ...getPresetMotionEndpoints('pan_horizontal', 2),
      },
    ];

    const cap = checkVideoExportCapability();

    // 1. Video Per Adegan
    const singleFile = await exportSingleSceneVideo(project, 0, '720p', cap, () => {});
    expect(singleFile.fileName).toBe('KisahLayar_Adegan_001.mp4');
    expect(singleFile.sizeBytes).toBeGreaterThan(0);
    expect(drawImageCalls.length).toBeGreaterThan(4);
    expect(drawImageCalls[0].dw).not.toBeCloseTo(drawImageCalls[drawImageCalls.length - 1].dw, 1);
    expect(fillTextCalls.join(' ')).toContain('Subtitle Adegan Pertama');
    expect(scheduledAudioSources).toHaveLength(1);

    drawImageCalls.length = 0;
    fillTextCalls.length = 0;
    scheduledAudioSources.length = 0;

    // 2. Full Video Gabungan
    const fullFile = await exportFullMergedVideo(project, '720p', cap, () => {});
    expect(fullFile.fileName).toBe('KisahLayar_Full_Video.mp4');
    expect(fullFile.durationSec).toBeCloseTo(1.1, 1);
    expect(fullFile.sizeBytes).toBeGreaterThan(0);
    const joinedText = fillTextCalls.join(' ');
    expect(joinedText).toContain('Subtitle Adegan Pertama');
    expect(joinedText).toContain('Subtitle Adegan Kedua');
    expect(scheduledAudioSources).toHaveLength(2);
    expect(scheduledAudioSources[1].when).toBeGreaterThan(scheduledAudioSources[0].when);

    drawImageCalls.length = 0;
    fillTextCalls.length = 0;
    scheduledAudioSources.length = 0;

    // 3. Video Terpisah
    const separateFiles = await exportSeparateSceneVideos(project, '720p', cap, () => {});
    expect(separateFiles).toHaveLength(2);
    expect(separateFiles[0].fileName).toBe('KisahLayar_Adegan_001.mp4');
    expect(separateFiles[1].fileName).toBe('KisahLayar_Adegan_002.mp4');
    expect(scheduledAudioSources).toHaveLength(2);

    // 4. Video dengan Musik Latar & Subtitle Dimatikan
    drawImageCalls.length = 0;
    fillTextCalls.length = 0;
    scheduledAudioSources.length = 0;
    project.backgroundMusicMood = 'sedih';
    project.backgroundMusicVolume = 0.25;
    project.autoSubtitleEnabled = false;
    const mutedSubWithMusic = await exportSingleSceneVideo(project, 0, '720p', cap, () => {});
    expect(mutedSubWithMusic.sizeBytes).toBeGreaterThan(0);
    // 1 musik latar + 1 audio narasi adegan
    expect(scheduledAudioSources).toHaveLength(2);
    expect(scheduledAudioSources[0].volume).toBeCloseTo(0.25, 2);
    expect(fillTextCalls.join(' ')).not.toContain('Subtitle Adegan Pertama');

    await deleteProjectFromDb(project.id);
  });

  it('otomatis melakukan fallback ke WebM/resolusi aman saat MediaRecorder MP4 gagal (onerror) pada rasio 9:16 Shorts', async () => {
    setupExportTestEnvironment(true);

    const attemptedConfigs: Array<{ mimeType?: string; videoBitsPerSecond?: number }> = [];
    const OriginalFakeRecorder = globalThis.MediaRecorder as unknown as {
      isTypeSupported: (m: string) => boolean;
    };

    class FlakyMp4MediaRecorder {
      static isTypeSupported = OriginalFakeRecorder.isTypeSupported;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType: string;
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: ((ev?: unknown) => void) | null = null;

      constructor(_stream: unknown, opts?: { mimeType?: string; videoBitsPerSecond?: number }) {
        attemptedConfigs.push({
          mimeType: opts?.mimeType,
          videoBitsPerSecond: opts?.videoBitsPerSecond,
        });
        this.mimeType = opts?.mimeType || 'video/webm';
      }

      start() {
        this.state = 'recording';
        // Simulasikan perangkat Android yang gagal merekam seluruh varian MP4
        if (this.mimeType.includes('mp4')) {
          queueMicrotask(() => {
            this.state = 'inactive';
            this.onerror?.({ error: { name: 'EncodingError', message: 'H264 hardware encoder rejected 9:16' } });
          });
        }
      }

      stop() {
        this.state = 'inactive';
        const chunk = new Blob(['WEBM_FALLBACK_STREAM_BYTES'], { type: this.mimeType });
        this.ondataavailable?.({ data: chunk });
        this.onstop?.();
      }
    }

    (globalThis as unknown as Record<string, unknown>).MediaRecorder = FlakyMp4MediaRecorder;

    const project = createEmptyProject('Proyek Shorts Fallback');
    project.aspectRatio = '9:16';
    project.backgroundMusicMood = 'none';
    project.scenes = [
      {
        ...project.scenes[0],
        durationSec: 0.55,
        narrationText: 'Kisah Shorts pertama.',
        subtitleText: 'Kisah Shorts Pertama',
      },
    ];

    const cap = checkVideoExportCapability();
    expect(cap.preferredFormat).toBe('mp4');

    const exported = await exportFullMergedVideo(project, '720p', cap, () => {});
    expect(attemptedConfigs.some((c) => c.mimeType?.includes('mp4'))).toBe(true);
    expect(exported.extension).toBe('webm');
    expect(exported.fileName).toBe('KisahLayar_Full_Video.webm');
    expect(exported.mimeType).toContain('webm');
    expect(exported.sizeBytes).toBeGreaterThan(0);

    await deleteProjectFromDb(project.id);
  });

  it('menghasilkan file WAV musik latar valid untuk setiap suasana (sedih, ceria, epik, tegang, damai)', async () => {
    for (const mood of ['sedih', 'ceria', 'epik', 'tegang', 'damai'] as const) {
      const wavBlob = getSynthesizedMusicWavBlob(mood);
      expect(wavBlob.type).toBe('audio/wav');
      expect(wavBlob.size).toBeGreaterThan(44);
      const header = new Uint8Array(await wavBlob.slice(0, 12).arrayBuffer());
      expect(String.fromCharCode(...header.slice(0, 4))).toBe('RIFF');
      expect(String.fromCharCode(...header.slice(8, 12))).toBe('WAVE');
    }
  });
});

describe('Penamaan File Ekspor & Dimensi Video', () => {
  it('memformat nama file adegan berurutan dan dimensi 720p/1080p', () => {
    expect(formatSceneFileName(1, 'mp4')).toBe('KisahLayar_Adegan_001.mp4');
    expect(formatSceneFileName(12, 'webm')).toBe('KisahLayar_Adegan_012.webm');
    expect(formatFullVideoFileName('mp4')).toBe('KisahLayar_Full_Video.mp4');
    expect(getVideoDimensions('9:16', '720p')).toEqual({ width: 720, height: 1280 });
    expect(getVideoDimensions('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(getVideoDimensions('1:1', '720p')).toEqual({ width: 720, height: 720 });
  });
});

describe('Pilihan Suara Bahasa Indonesia & Kirim Suara Tambahan', () => {
  it('menyediakan minimal 10 pilihan suara berbahasa Indonesia tanpa bahasa asing', () => {
    expect(INDONESIAN_VOICE_PRESETS.length).toBeGreaterThanOrEqual(10);
    for (const preset of INDONESIAN_VOICE_PRESETS) {
      expect(preset.lang).toBe('id-ID');
      expect(preset.name.length).toBeGreaterThan(3);
    }
    expect(new Set(INDONESIAN_VOICE_PRESETS.map((p) => p.id)).size).toBe(
      INDONESIAN_VOICE_PRESETS.length,
    );
  });

  it('mendeteksi format WAV/MP3 dan menyimpan 10 pilihan suara tambahan hasil Kirim Suara', async () => {
    expect(detectAudioFormatBadge({ name: 'suaraku.wav', type: 'audio/wav' })).toBe('WAV');
    expect(detectAudioFormatBadge({ name: 'narasi.mp3', type: 'audio/mpeg' })).toBe('MP3');
    expect(detectAudioFormatBadge({ name: 'rekam.webm', type: 'audio/webm' })).toBe('AUDIO');

    const proj = createEmptyProject('Proyek 10 Suara');
    expect(proj.voicePreference.voiceLang).toBe('id-ID');

    proj.customVoices = [];
    for (let i = 1; i <= 10; i += 1) {
      const sampleBlob = new Blob([`suara-sample-${i}`], { type: 'audio/wav' });
      const blobId = `vsample_test_${i}`;
      await saveMediaBlobToDb({
        id: blobId,
        projectId: proj.id,
        kind: 'voice_sample',
        mimeType: 'audio/wav',
        name: `Ini_Adal_Suaraku_${i}.wav`,
        size: sampleBlob.size,
        blob: sampleBlob,
        createdAt: Date.now() + i,
      });
      proj.customVoices.push({
        id: `cv_test_${i}`,
        name: `Ini Adal Suaraku ${i}`,
        format: 'WAV',
        blobId,
        mimeType: 'audio/wav',
        sizeBytes: sampleBlob.size,
        durationSec: 4.5,
        estimatedPitchFactor: 0.95,
        createdAt: Date.now() + i,
      });
    }

    await saveProjectToDb(proj);
    const loaded = await loadProjectFromDb(proj.id);
    expect(loaded?.customVoices).toHaveLength(10);
    expect(loaded?.customVoices?.[9].name).toBe('Ini Adal Suaraku 10');

    const dup = await duplicateProjectInDb(proj.id, 'Salinan 10 Suara');
    expect(dup.customVoices).toHaveLength(10);
    expect(dup.customVoices?.[0].blobId).not.toBe('vsample_test_1');
    const clonedSample = await getMediaBlobFromDb(dup.customVoices![0].blobId);
    expect(clonedSample).not.toBeNull();

    await deleteProjectFromDb(proj.id);
    await deleteProjectFromDb(dup.id);
  });
});

describe('Pemotongan Jumlah Adegan Sesuai Kolom Angka (sceneResize)', () => {
  it('membatasi jumlah adegan di rentang aman 1-60 dan memotong atau menambah adegan dengan menjaga urutan serta gambar', () => {
    expect(clampSceneCount(0)).toBe(1);
    expect(clampSceneCount(99)).toBe(60);
    expect(clampSceneCount(7)).toBe(7);

    const proj = createEmptyProject('Proyek Potong');
    proj.scenes[0].imageBlobId = 'img_1';
    proj.scenes[0].imageName = 'Panel 1';

    const expanded = resizeScenesToCount(
      proj.scenes,
      [
        {
          id: 'p1',
          order: 0,
          blobId: 'img_1',
          width: 100,
          height: 100,
          byteSize: 1024,
          assignedSceneId: null,
        },
        {
          id: 'p2',
          order: 1,
          blobId: 'img_2',
          width: 100,
          height: 100,
          byteSize: 1024,
          assignedSceneId: null,
        },
      ],
      4,
    );

    expect(expanded).toHaveLength(4);
    expect(expanded.map((s) => s.order)).toEqual([0, 1, 2, 3]);
    expect(expanded[0].imageBlobId).toBe('img_1');
    expect(expanded[1].imageBlobId).toBe('img_2');
    expect(expanded[2].imageBlobId).toBe('img_1');

    const shrunk = resizeScenesToCount(expanded, [], 2);
    expect(shrunk).toHaveLength(2);
    expect(shrunk.map((s) => s.order)).toEqual([0, 1]);
  });
});

describe('Konversi Base64 & MIME Video MP4/WebM (format)', () => {
  it('mengonversi Blob video dengan parameter codec berkoma tanpa menghasilkan prefix rusak atau bad base-64', async () => {
    const sampleBytes = new Uint8Array([0, 1, 2, 3, 255, 254, 127, 64, 33, 18, 99, 120]);
    const videoBlob = new Blob([sampleBytes], { type: 'video/mp4;codecs=avc1,mp4a' });

    const b64 = await blobToBase64(videoBlob);
    expect(b64).not.toContain(';base64,');
    expect(b64).not.toContain('mp4a');
    expect(/^[A-Za-z0-9+/]+=*$/.test(b64)).toBe(true);

    const restored = base64ToBlob(b64, 'video/mp4');
    const restoredBytes = new Uint8Array(await restored.arrayBuffer());
    expect(Array.from(restoredBytes)).toEqual(Array.from(sampleBytes));

    expect(normalizeFileMimeType('video/mp4;codecs=avc1,mp4a', 'KisahLayar_Full_Video.mp4')).toBe(
      'video/mp4',
    );
    expect(normalizeFileMimeType('', 'KisahLayar_Adegan_001.webm')).toBe('video/webm');
  });
});

describe('Pembuatan Thumbnail Otomatis (autoThumbnailService)', () => {
  it('menghasilkan dimensi dan teks hook thumbnail yang pas untuk YouTube, Shorts, dan Facebook', () => {
    expect(getThumbnailDimensions('youtube', 'feed')).toEqual({ width: 1280, height: 720 });
    expect(getThumbnailDimensions('youtube_shorts', 'feed')).toEqual({ width: 720, height: 1280 });
    expect(getThumbnailDimensions('facebook', 'feed')).toEqual({ width: 1080, height: 1080 });
    expect(getThumbnailDimensions('facebook', 'reels')).toEqual({ width: 720, height: 1280 });

    const hook = deriveThumbnailHook('Kisah Isra Mikraj: Rahasia 7 Langit yang Menggetarkan Hati #Shorts');
    expect(hook).toBe('RAHASIA 7 LANGIT YANG MENGGETARKAN');
    expect(hook).not.toContain('#');

    const fallbackHook = deriveThumbnailHook('', ['Perjalanan penuh keajaiban menembus langit malam.']);
    expect(fallbackHook).toBe('PERJALANAN PENUH KEAJAIBAN MENEMBUS LANGIT');

    const lines = wrapThumbnailLines('RAHASIA BESAR KISAH TELADAN NABI', 220, (t) => t.length * 16, 3);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.length).toBeLessThanOrEqual(3);
  });
});

describe('Perbaikan Durasi Video WebM/MP4 & Frame Awal Thumbnail (videoDurationFixer)', () => {
  it('menyuntikkan Duration EBML dan panjang Segment pada WebM tanpa durasi', () => {
    const sampleWebm = new Uint8Array([
      // EBML header (12 bytes total: 4 ID + 1 size(7) + 7 payload)
      0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x81,
      // Segment ID + unknown 8-byte VINT
      0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
      // Info (size = 7): TimecodeScale = 1_000_000 (0x0F4240)
      0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40,
      // Cluster (size = 11): Timecode (4500 = 0x1194) + SimpleBlock (track 1, rel +500ms)
      0x1f, 0x43, 0xb6, 0x75, 0x8b, 0xe7, 0x82, 0x11, 0x94, 0xa3, 0x84, 0x81, 0x01, 0xf4, 0x80,
      0xaa,
    ]);

    const patched = patchWebmDurationBytes(sampleWebm, 4.0);
    expect(patched.length).toBeGreaterThan(sampleWebm.length);

    let foundDur = -1;
    for (let i = 0; i < patched.length - 11; i += 1) {
      if (patched[i] === 0x44 && patched[i + 1] === 0x89 && patched[i + 2] === 0x88) {
        const view = new DataView(patched.buffer, patched.byteOffset + i + 3, 8);
        foundDur = view.getFloat64(0, false);
        break;
      }
    }
    expect(foundDur).toBeCloseTo(5000, 1);

    // Segment size VINT should no longer be unknown all-0xFF
    expect(patched[16]).toBe(0x01);
    expect(patched[23]).not.toBe(0xff);
  });

  it('memperbaiki durasi mvhd, tkhd, mdhd, dan mehd pada MP4 terfragmentasi (fMP4)', () => {
    const makeBox = (type: string, payload: Uint8Array): Uint8Array => {
      const box = new Uint8Array(8 + payload.length);
      const view = new DataView(box.buffer);
      view.setUint32(0, box.length, false);
      for (let i = 0; i < 4; i += 1) box[4 + i] = type.charCodeAt(i);
      box.set(payload, 8);
      return box;
    };
    const concat = (...arrs: Uint8Array[]): Uint8Array => {
      const total = arrs.reduce((s, a) => s + a.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const a of arrs) {
        out.set(a, off);
        off += a.length;
      }
      return out;
    };

    const ftyp = makeBox('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]));
    const mvhdPayload = new Uint8Array(100);
    new DataView(mvhdPayload.buffer).setUint32(12, 1000, false);
    const mvhd = makeBox('mvhd', mvhdPayload);

    const tkhdPayload = new Uint8Array(84);
    new DataView(tkhdPayload.buffer).setUint32(12, 1, false);
    const tkhd = makeBox('tkhd', tkhdPayload);

    const mdhdPayload = new Uint8Array(24);
    new DataView(mdhdPayload.buffer).setUint32(12, 90000, false);
    const mdhd = makeBox('mdhd', mdhdPayload);
    const mdia = makeBox('mdia', mdhd);
    const trak = makeBox('trak', concat(tkhd, mdia));

    const mehdPayload = new Uint8Array(8);
    const mvex = makeBox('mvex', makeBox('mehd', mehdPayload));
    const moov = makeBox('moov', concat(mvhd, trak, mvex));

    const tfhdPayload = new Uint8Array(12);
    new DataView(tfhdPayload.buffer).setUint32(0, 0x000008, false);
    new DataView(tfhdPayload.buffer).setUint32(4, 1, false);
    new DataView(tfhdPayload.buffer).setUint32(8, 90000, false);
    const tfhd = makeBox('tfhd', tfhdPayload);
    const trunPayload = new Uint8Array(8);
    new DataView(trunPayload.buffer).setUint32(4, 2, false);
    const trun = makeBox('trun', trunPayload);
    const moof = makeBox('moof', makeBox('traf', concat(tfhd, trun)));

    const fmp4 = concat(ftyp, moov, moof);
    const patched = patchMp4DurationBytes(fmp4, 1.0);
    const view = new DataView(patched.buffer);

    expect(view.getUint32(48, false)).toBe(2000);
  });

  it('menjaga alpha frame 0 tetap penuh saat fadeInEnabled=false agar thumbnail video tidak hitam', () => {
    const project = createEmptyProject('Test Thumbnail Frame 0');
    const scene = { ...project.scenes[0], transition: 'fade' as const, durationSec: 5 };
    const { ctx } = createInstrumentedCanvasContext();
    const fakeImg = { naturalWidth: 1280, naturalHeight: 720, width: 1280, height: 720 } as HTMLImageElement;

    const frameOpening = renderSceneFrame(ctx, {
      scene,
      sceneNumber: 1,
      image: fakeImg,
      defaultSubtitleStyle: project.defaultSubtitleStyle,
      elapsedSec: 0,
      canvasWidth: 720,
      canvasHeight: 1280,
      fadeInEnabled: false,
    });
    expect(frameOpening.imageGeometry.alpha).toBe(1);

    const frameNextScene = renderSceneFrame(ctx, {
      scene,
      sceneNumber: 2,
      image: fakeImg,
      defaultSubtitleStyle: project.defaultSubtitleStyle,
      elapsedSec: 0,
      canvasWidth: 720,
      canvasHeight: 1280,
      fadeInEnabled: true,
    });
    expect(frameNextScene.imageGeometry.alpha).toBe(0);
  });
});

describe('Dukungan Mode Laptop (Web Desktop Fallback & Keamanan Upload)', () => {
  it('memotong prompt cerita menjadi jumlah adegan tepat tanpa AndroidBridge', () => {
    const res = generateLocalAutoNarration({
      prompt: 'Pagi itu nelayan tua berlayar menembus kabut. Ombak tinggi mengguncang perahu kayu. Dia berdoa dalam hati. Akhirnya matahari terbit dan pantai terlihat di kejauhan.',
      style: 'Inspiratif',
      sceneCount: 4,
      existingNarrations: [],
    });
    expect(res.scenes).toHaveLength(4);
    expect(res.source).toBe('local_web');
    expect(res.scenes.every((s) => s.narrationText.trim().length > 0)).toBe(true);
    expect(res.scenes.every((s) => s.subtitleText.trim().length > 0)).toBe(true);
  });

  it('menghasilkan Judul, Deskripsi & Tag SEO Bahasa Indonesia untuk YouTube Shorts', () => {
    const seo = generateLocalYouTubeSeo({
      projectTitle: 'Perjalanan Nelayan Tua',
      platform: 'youtube_shorts',
      style: 'Inspiratif',
      narrations: ['Nelayan tua berlayar menembus badai laut demi keluarganya di rumah.'],
    });
    expect(seo.title).toContain('#Shorts');
    expect(seo.title.length).toBeLessThanOrEqual(100);
    expect(seo.description).toContain('#Shorts');
    expect(seo.tags.length).toBeGreaterThan(5);
  });

  it('membersihkan kode HTML dari error API dan memvalidasi HTTPS uploadLocation tepercaya', () => {
    const cleaned = extractCleanApiErrorMessage(
      '<html><body><h1>401 Unauthorized</h1><p>Token expired</p></body></html>',
      401,
      'Gagal upload',
    );
    expect(cleaned).not.toContain('<html>');
    expect(cleaned).not.toContain('<h1>');
    expect(cleaned.length).toBeGreaterThan(0);

    const jsonErr = extractCleanApiErrorMessage(
      JSON.stringify({ error: { message: 'Kuota YouTube harian habis.' } }),
      403,
      'Gagal upload',
    );
    expect(jsonErr).toBe('Kuota YouTube harian habis.');

    expect(
      isTrustedUploadLocation('https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc', 'google'),
    ).toBe(true);
    expect(isTrustedUploadLocation('http://www.googleapis.com/upload', 'google')).toBe(false);
    expect(isTrustedUploadLocation('https://evil.example.com/upload', 'google')).toBe(false);
    expect(
      isTrustedUploadLocation('https://graph-video.facebook.com/v20.0/123/videos', 'facebook'),
    ).toBe(true);
  });
});

describe('Sinkronisasi Cloud & Keamanan Data (cloudSyncService)', () => {
  it('menyelesaikan konflik multi-perangkat berdasarkan updatedAt terbaru (last-write-wins)', () => {
    expect(resolveProjectConflict({ updatedAt: 2000 }, { updatedAt: 1000 })).toBe('local');
    expect(resolveProjectConflict({ updatedAt: 1000 }, { updatedAt: 2500 })).toBe('remote');
    expect(resolveProjectConflict({ updatedAt: 1500 }, { updatedAt: 1500 })).toBe('equal');
  });

  it('menyaring field sensitif (token OAuth / id) serta nilai undefined sebelum dikirim ke Firestore', () => {
    const project = createEmptyProject('Proyek Cloud Uji');
    const tainted = {
      ...project,
      youtubeAccessToken: 'secret-yt-token',
      facebookAccessToken: 'secret-fb-token',
      clientSecret: 'super-secret',
      aiPrompt: undefined,
    } as typeof project & Record<string, unknown>;

    const clean = sanitizeProjectForCloud('user_abc_123', tainted);
    expect(clean.userId).toBe('user_abc_123');
    expect(clean.name).toBe('Proyek Cloud Uji');
    expect('id' in clean).toBe(false);
    expect('youtubeAccessToken' in clean).toBe(false);
    expect('facebookAccessToken' in clean).toBe(false);
    expect('clientSecret' in clean).toBe(false);
    expect(Object.values(clean).every((v) => v !== undefined)).toBe(true);
  });

  it('menampilkan label status sinkronisasi Bahasa Indonesia yang akurat', () => {
    expect(getSyncStatusLabel('local', false)).toBe('Offline / Tersimpan Lokal');
    expect(getSyncStatusLabel('offline', true)).toBe('Offline / Tersimpan Lokal');
    expect(getSyncStatusLabel('syncing', true)).toBe('Menyinkronkan...');
    expect(getSyncStatusLabel('syncing', true, 2)).toBe('Menyinkronkan (2)...');
    expect(getSyncStatusLabel('synced', true)).toBe('Tersimpan di Cloud');
  });

  it('menyimpan collageCategories dan pengaturan presisi garis putih ke payload cloud dengan aman', () => {
    const project = createEmptyProject('Proyek Multi Kategori');
    project.collageBorderColorMode = 'white';
    project.collageBorderHex = '#ffffff';
    project.collageStrictBorderOnly = true;
    project.collageInsetPx = 2;
    project.collageCategories = [
      {
        id: 'cat_a',
        name: 'Kategori A',
        collageBlobId: 'blob_a',
        collageFileName: 'kolase_a.jpg',
        collageWidth: 1280,
        collageHeight: 720,
        panelCount: 10,
        createdAt: 1000,
      },
      {
        id: 'cat_b',
        name: 'Kategori B',
        collageBlobId: 'blob_b',
        collageFileName: 'kolase_b.jpg',
        collageWidth: 640,
        collageHeight: 450,
        panelCount: 10,
        createdAt: 2000,
      },
    ];

    const clean = sanitizeProjectForCloud('user_abc_123', project);
    expect(clean.collageBorderColorMode).toBe('white');
    expect(clean.collageStrictBorderOnly).toBe(true);
    expect(clean.collageInsetPx).toBe(2);
    expect(Array.isArray(clean.collageCategories)).toBe(true);
    expect((clean.collageCategories as unknown[]).length).toBe(2);
    expect(Object.values(clean).every((v) => v !== undefined)).toBe(true);
  });
});

describe('Presisi Garis Putih, Abaikan Garis Dalam Foto & Grid 16:9 / 640×450', () => {
  function makeBuf(w: number, h: number, bg: [number, number, number]): Uint8ClampedArray {
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      buf[i * 4] = bg[0];
      buf[i * 4 + 1] = bg[1];
      buf[i * 4 + 2] = bg[2];
      buf[i * 4 + 3] = 255;
    }
    return buf;
  }

  function paintPhotoWithInternalLines(
    buf: Uint8ClampedArray,
    W: number,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    seed: number,
  ) {
    const internalY = ry + Math.floor(rh * (0.25 + (seed % 3) * 0.2));
    const internalX = rx + Math.floor(rw * (0.25 + ((seed + 1) % 3) * 0.2));
    for (let y = ry; y < ry + rh; y += 1) {
      for (let x = rx; x < rx + rw; x += 1) {
        const idx = (y * W + x) * 4;
        // Simulate textured photo + strong internal lines spanning up to 85% of this cell
        // plus a bright white sky band at the top of cell 1 (which must NEVER trigger a cut)
        const isBrightSky = seed === 1 && y < ry + 26;
        const isInternalH = y === internalY && x > rx + 6 && x < rx + rw - 10;
        const isInternalV = x === internalX && y > ry + 6 && y < ry + rh - 10;
        if (isBrightSky) {
          buf[idx] = 248;
          buf[idx + 1] = 249;
          buf[idx + 2] = 252;
        } else if (isInternalH || isInternalV) {
          buf[idx] = 255;
          buf[idx + 1] = 255;
          buf[idx + 2] = 255;
        } else {
          buf[idx] = 40 + ((x * 5 + seed * 37) % 140);
          buf[idx + 1] = 60 + ((y * 7 + seed * 29) % 130);
          buf[idx + 2] = 55 + ((x * 3 + y * 5 + seed * 43) % 130);
        }
        buf[idx + 3] = 255;
      }
    }
  }

  it('mengunci tepat 4 kotak pada garis putih penuh dan tidak pernah memotong garis putih atau langit di dalam foto', () => {
    const W = 416;
    const H = 246;
    const buf = makeBuf(W, H, [255, 255, 255]);
    // 2×2 grid, outer margin 6px, center white divider 4px -> each cell exactly 200×115
    paintPhotoWithInternalLines(buf, W, 6, 6, 200, 115, 1);
    paintPhotoWithInternalLines(buf, W, 210, 6, 200, 115, 2);
    paintPhotoWithInternalLines(buf, W, 6, 125, 200, 115, 3);
    paintPhotoWithInternalLines(buf, W, 210, 125, 200, 115, 4);

    const resAuto = detectCollagePanelsFromImageData(buf, W, H, 60, W, H, {
      borderColorMode: 'auto',
    });
    expect(resAuto.detectionMethod).toBe('white_border');
    expect(resAuto.rects).toHaveLength(4);
    expect(resAuto.rects[0]).toMatchObject({ x: 6, y: 6, width: 200, height: 115 });
    expect(resAuto.rects[3]).toMatchObject({ x: 210, y: 125, width: 200, height: 115 });

    const resStrict = detectCollagePanelsFromImageData(buf, W, H, 60, W, H, {
      borderColorMode: 'white',
      strictBorderOnly: true,
      insetPx: 2,
    });
    expect(resStrict.rects).toHaveLength(4);
    expect(resStrict.rects[0]).toMatchObject({ x: 8, y: 8, width: 196, height: 111 });
  });

  it('menghitung grid 16:9 dan 640×450 tanpa drift pembulatan dan mengunci dimensi output', () => {
    // 10 kotak 16:9 (5 kolom × 2 baris) pada kanvas 1600×360
    const aspect169 = resolveCellTargetAspect('16:9');
    const layout169 = computeCollageRectsByCount(1600, 360, 10, {
      targetCellAspect: aspect169,
      outerMarginX: 0,
      outerMarginY: 0,
      gapX: 0,
      gapY: 0,
    });
    expect(layout169.rects).toHaveLength(10);
    expect(layout169.cols).toBe(5);
    expect(layout169.rows).toBe(2);
    expect(layout169.rects[0].width).toBe(320);
    expect(layout169.rects[0].height).toBe(180);
    expect(layout169.rects[4].x + layout169.rects[4].width).toBe(1600);
    expect(layout169.rects[9].y + layout169.rects[9].height).toBe(360);

    // Independent margins/gaps + inset trim on 640×450 grid
    const rects640 = computeCollageCropRects(1310, 924, {
      rows: 2,
      cols: 2,
      outerMarginPx: 0,
      gapPx: 0,
      outerMarginX: 10,
      outerMarginY: 8,
      gapX: 10,
      gapY: 8,
      insetPx: 0,
      targetCellRatio: '640x450',
      lockOutputSize: true,
    });
    expect(rects640).toHaveLength(4);
    expect(rects640[0]).toMatchObject({ x: 10, y: 8, width: 640, height: 450 });
    expect(rects640[1]).toMatchObject({ x: 660, y: 8, width: 640, height: 450 });
    expect(rects640[2]).toMatchObject({ x: 10, y: 466, width: 640, height: 450 });
    expect(rects640[3]).toMatchObject({ x: 660, y: 466, width: 640, height: 450 });

    const out640 = resolveCellOutputDimensions({
      rows: 2,
      cols: 2,
      outerMarginPx: 0,
      gapPx: 0,
      targetCellRatio: '640x450',
      lockOutputSize: true,
    });
    expect(out640).toEqual({ width: 640, height: 450 });
  });

  it('mereplikasi SATU kotak acuan (#1) ke seluruh kotak kolase secara persis seragam (Lakukan untuk Semua)', () => {
    // Kasus nyata: kolase 2×5 = 10 kotak berukuran persis 640×450, margin awal x=12, y=14, jarak antar kotak gapX=8, gapY=10
    const rects10 = replicateTemplateBoxAcrossGrid(3260, 940, {
      x: 12,
      y: 14,
      width: 640,
      height: 450,
      rows: 2,
      cols: 5,
      gapX: 8,
      gapY: 10,
      maxBoxes: 10,
    });
    expect(rects10).toHaveLength(10);
    // Semua kotak harus persis 640×450 tanpa drift 1 px pun
    for (const r of rects10) {
      expect(r.width).toBe(640);
      expect(r.height).toBe(450);
    }
    expect(rects10[0]).toMatchObject({ x: 12, y: 14, width: 640, height: 450 });
    expect(rects10[1]).toMatchObject({ x: 660, y: 14, width: 640, height: 450 });
    expect(rects10[4]).toMatchObject({ x: 2604, y: 14, width: 640, height: 450 });
    expect(rects10[5]).toMatchObject({ x: 12, y: 474, width: 640, height: 450 });
    expect(rects10[9]).toMatchObject({ x: 2604, y: 474, width: 640, height: 450 });

    // Mendukung batas maxBoxes (misal 7 kotak dalam grid 2×4)
    const rects7 = replicateTemplateBoxAcrossGrid(1000, 500, {
      x: 10,
      y: 10,
      width: 230,
      height: 230,
      rows: 2,
      cols: 4,
      gapX: 10,
      gapY: 10,
      maxBoxes: 7,
    });
    expect(rects7).toHaveLength(7);

    // saran susunan grid 10 kotak lanskap 16:9
    const suggested = suggestGridDimensionsForCount(1600, 360, 10, 16 / 9);
    expect(suggested).toEqual({ rows: 2, cols: 5 });

    // Inferensi otomatis jumlah foto dari posisi & ukuran Kotak #1 (tanpa pilih jumlah manual)
    const inferred2x5 = inferGridCountFromBox(3256, 938, {
      x: 12,
      y: 14,
      width: 640,
      height: 450,
      gapX: 8,
      gapY: 10,
    });
    expect(inferred2x5).toEqual({ rows: 2, cols: 5, maxBoxes: 10 });

    const inferred5x2 = inferGridCountFromBox(1280, 2250, {
      x: 0,
      y: 0,
      width: 640,
      height: 450,
      gapX: 0,
      gapY: 0,
    });
    expect(inferred5x2).toEqual({ rows: 5, cols: 2, maxBoxes: 10 });

    const inferredFromDetected = inferTemplateFromDetectedRects(rects10, 3256, 938);
    expect(inferredFromDetected.rows).toBe(2);
    expect(inferredFromDetected.cols).toBe(5);
    expect(inferredFromDetected.maxBoxes).toBe(10);
    expect(inferredFromDetected.gapX).toBe(8);
    expect(inferredFromDetected.gapY).toBe(10);
  });
});

describe('Konversi PCM ke WAV untuk Web Gemini TTS (webTtsService)', () => {
  it('membungkus PCM 16-bit mono menjadi file WAV valid dengan header RIFF/WAVE dan resampling kecepatan', () => {
    const sampleCount = 1000;
    const pcm = new Uint8Array(sampleCount * 2);
    const dv = new DataView(pcm.buffer);
    for (let i = 0; i < sampleCount; i++) {
      dv.setInt16(i * 2, Math.round(Math.sin(i / 8) * 12000), true);
    }

    const wav = wrapPcm16AsWavBytes(pcm, 24000);
    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    expect(String.fromCharCode(wav[0], wav[1], wav[2], wav[3])).toBe('RIFF');
    expect(String.fromCharCode(wav[8], wav[9], wav[10], wav[11])).toBe('WAVE');
    expect(String.fromCharCode(wav[36], wav[37], wav[38], wav[39])).toBe('data');
    const wavView = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(wavView.getUint32(24, true)).toBe(24000);
    expect(wavView.getUint32(40, true)).toBe(pcm.byteLength);

    const faster = resamplePcm16Mono(pcm, 1.25);
    expect(faster.byteLength % 2).toBe(0);
    expect(faster.byteLength / 2).toBe(Math.round(sampleCount / 1.25));
  });

  it('memecah narasi Indonesia panjang per kalimat tanpa memotong kata', () => {
    const longStory =
      'Di langit yang diam, ada rahasia besar yang tidak pernah diketahui oleh manusia. Angin malam berhembus pelan melewati lembah sunyi di balik pegunungan tua. Satu per satu bintang mulai bersinar terang menandakan perjalanan panjang akhirnya dimulai.';
    const chunks = splitIndonesianTextForTts(longStory, 100);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(100);
    }
    expect(chunks.join(' ')).toBe(longStory);
  });
});

describe('Pencocokan Pintar Gambar & Durasi Narasi (sceneDuration + smartSceneMatcher)', () => {
  it('menjaga durasi adegan minimal sepanjang audio narasi agar suara tidak terpotong', () => {
    const estimated = estimateNarrationDurationSec(
      'Di langit yang diam, ada rahasia yang tidak diketahui manusia. Satu bintang jatuh perlahan.',
      1.0,
    );
    expect(estimated).toBeGreaterThan(4.5);
    expect(estimated).toBeLessThan(15);

    const effective = resolveEffectiveSceneDurationSec(
      { durationSec: 3.0, audioDurationSec: 6.2, narrationText: 'Narasi panjang', subtitleText: '' },
      null,
      1.0,
    );
    expect(effective).toBeGreaterThanOrEqual(6.5);

    const proj = createEmptyProject('Uji Durasi');
    proj.scenes[0].narrationText = 'Halo semuanya, hari ini kita belajar kisah inspiratif yang sangat menyentuh hati.';
    proj.scenes[0].durationSec = 2.0;
    proj.scenes[0].audioDurationSec = 7.4;
    const fitted = applySmartDurationsToScenes(proj.scenes, 1.0);
    expect(fitted.adjustedCount).toBeGreaterThanOrEqual(1);
    expect(fitted.scenes[0].durationSec).toBeCloseTo(7.8, 0);
  });

  it('mem-parsing JSON pencocokan gambar AI dengan pemetaan unik 1-ke-1 tanpa duplikat', () => {
    const raw =
      '```json\n{"assignments":[{"sceneNumber":1,"imageNumber":2,"reason":"langit malam"},{"sceneNumber":2,"imageNumber":2,"reason":"duplikat"},{"sceneNumber":3,"imageNumber":1,"reason":"kota"}]}\n```';
    const mapped = parseVisionAssignmentsJson(raw, 3, 3);
    expect(mapped).toHaveLength(3);
    const chosenImages = new Set(mapped.map((m) => m.imageIndex));
    expect(chosenImages.size).toBe(3);
    expect(mapped[0].imageIndex).toBe(1);
    expect(mapped[2].imageIndex).toBe(0);
  });
});

describe('Ganti Akun YouTube Multi-Channel (webSocialService)', () => {
  it('menyimpan Akun A dan Akun B sekaligus serta bisa berganti bolak-balik dengan akurat', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as unknown as Record<string, unknown>).window;
    const prevFetch = globalThis.fetch;

    (globalThis as unknown as Record<string, unknown>).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    globalThis.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? '');
      const isA = auth.includes('TOKEN_A');
      return new Response(
        JSON.stringify({
          items: [
            {
              id: isA ? 'UC_CHANNEL_A' : 'UC_CHANNEL_B',
              snippet: { title: isA ? 'Channel Akun A' : 'Channel Akun B' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const afterA = await connectYouTubeTokenWeb({
        accessToken: 'TOKEN_A_VALID_1234567890',
        clientId: 'client-id.apps.googleusercontent.com',
        targetPlatform: 'youtube',
        baseStatus: DEFAULT_SOCIAL_STATUS,
      });
      expect(afterA.youtube.connected).toBe(true);
      expect(afterA.youtube.channelId).toBe('UC_CHANNEL_A');
      expect(afterA.youtube.accounts).toHaveLength(1);

      const afterB = await connectYouTubeTokenWeb({
        accessToken: 'TOKEN_B_VALID_1234567890',
        clientId: 'client-id.apps.googleusercontent.com',
        targetPlatform: 'youtube',
        baseStatus: afterA,
      });
      expect(afterB.youtube.channelId).toBe('UC_CHANNEL_B');
      expect(afterB.youtube.accounts).toHaveLength(2);

      // Switch back to Account A
      const switchedToA = selectYouTubeAccountWeb('UC_CHANNEL_A', 'youtube', afterB);
      expect(switchedToA.youtube.channelId).toBe('UC_CHANNEL_A');
      expect(switchedToA.youtube.channelTitle).toBe('Channel Akun A');
      expect(switchedToA.youtube.accessToken).toBe('TOKEN_A_VALID_1234567890');

      // Switch to Account B
      const switchedToB = selectYouTubeAccountWeb('UC_CHANNEL_B', 'youtube', switchedToA);
      expect(switchedToB.youtube.channelId).toBe('UC_CHANNEL_B');
      expect(switchedToB.youtube.channelTitle).toBe('Channel Akun B');
      expect(switchedToB.youtube.accessToken).toBe('TOKEN_B_VALID_1234567890');

      // Disconnecting B leaves A intact as active
      const afterDisconnectB = disconnectYouTubeAccountWeb('youtube', 'UC_CHANNEL_B', switchedToB);
      expect(afterDisconnectB.youtube.connected).toBe(true);
      expect(afterDisconnectB.youtube.channelId).toBe('UC_CHANNEL_A');
      expect(afterDisconnectB.youtube.accounts).toHaveLength(1);
    } finally {
      globalThis.fetch = prevFetch;
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
    }
  });
});

describe('Judul YouTube Pintar & Hook Thumbnail 3D', () => {
  it('mendeteksi nama placeholder seperti Kisah Pertamaku dan menggantinya dengan judul sesuai cerita', () => {
    expect(isDefaultPlaceholderTitle('Kisah Pertamaku')).toBe(true);
    expect(isDefaultPlaceholderTitle('Proyek Baru')).toBe(true);
    expect(isDefaultPlaceholderTitle('Misteri Pintu Langit')).toBe(false);

    const narrations = [
      'Suatu malam yang sunyi di sebuah desa kecil.',
      'Izrail sudah berdiri di pintumu saat bumi menangis kehilangan orang saleh!',
    ];
    const smartTitle = deriveSmartStoryTitle({
      projectTitle: 'Kisah Pertamaku',
      platform: 'youtube',
      narrations,
    });
    expect(smartTitle.toLowerCase()).not.toContain('kisah pertamaku');
    expect(smartTitle.toLowerCase()).toContain('izrail');

    const seo = generateLocalYouTubeSeo({
      projectTitle: 'Kisah Pertamaku',
      platform: 'youtube',
      narrations,
    });
    expect(seo.title.toLowerCase()).not.toContain('kisah pertamaku');
    expect(seo.recommendedSceneNumber).toBe(2);
    expect(seo.thumbnailHeadline).not.toContain('KISAH PERTAMAKU');

    const hook = deriveSmartHookHeadline('Kisah Pertamaku', [
      'Izrail sudah di pintumu!',
    ]);
    expect(hook).toBe('IZRAIL SUDAH DI PINTUMU!');
  });

  it('memecah teks hook menjadi 2–3 baris dramatis yang seimbang untuk thumbnail 3D', () => {
    expect(splitHookLinesForImpact('IZRAIL SUDAH DI PINTUMU!')).toEqual([
      'IZRAIL',
      'SUDAH',
      'DI PINTUMU!',
    ]);
    expect(splitHookLinesForImpact('RAHASIA TERUNGKAP!')).toEqual([
      'RAHASIA',
      'TERUNGKAP!',
    ]);
  });

  it('memvalidasi jadwal tayang YouTube (publishAt ISO UTC) dengan benar', () => {
    const iso = formatScheduledPublishIso('2026-12-28', '18:30');
    expect(iso).toBeTruthy();
    expect(iso!.endsWith('Z')).toBe(true);
    expect(formatScheduledPublishIso('2026-02-31', '12:00')).toBeNull();

    const now = Date.parse('2026-12-27T12:00:00.000Z');
    expect(validateScheduledPublishTime('2026-12-28T10:00:00.000Z', now)).toBeNull();
    expect(validateScheduledPublishTime('2026-12-27T12:00:30.000Z', now)).toBeTruthy();
    expect(validateScheduledPublishTime(null, now)).toBeTruthy();
  });

  it('menormalisasi Authorized JavaScript origin dan redirect URI Web OAuth agar bebas mismatch', () => {
    expect(
      getWebOAuthRedirectConfig('https://kisah-layar-laptop.kangbas9411.workers.dev///'),
    ).toEqual({
      origin: 'https://kisah-layar-laptop.kangbas9411.workers.dev',
      redirectUri: 'https://kisah-layar-laptop.kangbas9411.workers.dev/',
    });
    expect(
      getWebOAuthRedirectConfig('https://kisah-layar-laptop.kangbas9411.workers.dev'),
    ).toEqual({
      origin: 'https://kisah-layar-laptop.kangbas9411.workers.dev',
      redirectUri: 'https://kisah-layar-laptop.kangbas9411.workers.dev/',
    });
  });
});

