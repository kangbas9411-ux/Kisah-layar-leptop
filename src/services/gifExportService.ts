import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import type {
  ExportProgressState,
  StudioProject,
} from '../types/studio';

export interface GifSettings {
  fps: number;
  speedMultiplier: number;
  maxDimension: 360 | 480 | 640;
  repeat: number;
}

export interface ExportedGifResult {
  fileName: string;
  blob: Blob;
  sizeBytes: number;
  width: number;
  height: number;
  frameCount: number;
}
import { loadImageElementFromBlob } from './collageService';
import { getMediaBlobFromDb } from './projectDb';
import { renderSceneFrame } from './videoCanvasRenderer';

function computeGifDimensions(
  aspectRatio: StudioProject['aspectRatio'],
  maxDim: number,
): { width: number; height: number } {
  switch (aspectRatio) {
    case '9:16':
      return { width: Math.round((maxDim * 9) / 16), height: maxDim };
    case '16:9':
      return { width: maxDim, height: Math.round((maxDim * 9) / 16) };
    case '1:1':
      return { width: maxDim, height: maxDim };
  }
}

/**
 * Generates an animated GIF locally in the browser using gifenc across all scenes.
 */
export async function exportProjectToGif(
  project: StudioProject,
  settings: GifSettings,
  onProgress: (state: ExportProgressState) => void,
  signal?: AbortSignal,
): Promise<ExportedGifResult> {
  if (project.scenes.length === 0) {
    throw new Error('Tidak ada adegan untuk dijadikan GIF.');
  }

  const { width, height } = computeGifDimensions(project.aspectRatio, settings.maxDimension);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Konteks Canvas 2D tidak tersedia.');
  }

  const loadedImages: Array<HTMLImageElement | null> = [];
  for (let i = 0; i < project.scenes.length; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Pembuatan GIF dibatalkan.', 'AbortError');
    }
    const sc = project.scenes[i];
    if (sc.imageBlobId) {
      const rec = await getMediaBlobFromDb(sc.imageBlobId);
      loadedImages.push(rec ? await loadImageElementFromBlob(rec.blob) : null);
    } else {
      loadedImages.push(null);
    }
  }

  const fps = Math.max(4, Math.min(20, settings.fps));
  const speed = Math.max(0.5, Math.min(3, settings.speedMultiplier));
  const frameDelayMs = Math.max(20, Math.round(1000 / (fps * speed)));

  const sceneFrameCounts = project.scenes.map((sc) =>
    Math.max(2, Math.round(Math.max(0.5, sc.durationSec) * fps)),
  );
  const totalFrames = sceneFrameCounts.reduce((a, b) => a + b, 0);

  const gif = GIFEncoder();
  let renderedFrames = 0;

  for (let sIdx = 0; sIdx < project.scenes.length; sIdx += 1) {
    const scene = project.scenes[sIdx];
    const image = loadedImages[sIdx];
    const framesInScene = sceneFrameCounts[sIdx];
    const dur = Math.max(0.5, scene.durationSec);

    for (let f = 0; f < framesInScene; f += 1) {
      if (signal?.aborted) {
        throw new DOMException('Pembuatan GIF dibatalkan.', 'AbortError');
      }

      const elapsedSec = (f / Math.max(1, framesInScene - 1)) * dur;
      renderSceneFrame(ctx, {
        scene,
        sceneNumber: sIdx + 1,
        image,
        defaultSubtitleStyle: project.defaultSubtitleStyle,
        elapsedSec,
        canvasWidth: width,
        canvasHeight: height,
      });

      const imageData = ctx.getImageData(0, 0, width, height);
      const palette = quantize(imageData.data, 256);
      const indexedPixels = applyPalette(imageData.data, palette);

      gif.writeFrame(indexedPixels, width, height, {
        palette,
        delay: frameDelayMs,
        repeat: renderedFrames === 0 ? settings.repeat : undefined,
      });

      renderedFrames += 1;
      onProgress({
        active: true,
        label: `Menyusun GIF (${renderedFrames}/${totalFrames} frame)...`,
        percent: Math.min(99, Math.round((renderedFrames / totalFrames) * 100)),
        currentSceneIndex: sIdx + 1,
        totalScenes: project.scenes.length,
      });

      // Yield periodically so UI stays responsive on mobile
      if (renderedFrames % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  gif.finish();
  const bytes = gif.bytesView();
  const safeBuffer = new Uint8Array(bytes.byteLength);
  safeBuffer.set(bytes);
  const blob = new Blob([safeBuffer], { type: 'image/gif' });

  onProgress({
    active: false,
    label: 'GIF selesai dibuat',
    percent: 100,
    currentSceneIndex: project.scenes.length,
    totalScenes: project.scenes.length,
  });

  return {
    fileName: 'KisahLayar_Animasi.gif',
    blob,
    sizeBytes: blob.size,
    width,
    height,
    frameCount: renderedFrames,
  };
}
