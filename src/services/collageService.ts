import type {
  CollageCutRect,
  CollageGridConfig,
  CutPanelItem,
  MediaBlobRecord,
} from '../types/studio';
import {
  detectCollagePanelsFromImageData,
  type CollageDetectionResult,
} from '../utils/collageDetector';
import { computeCollageCropRects } from '../utils/collageMath';
import { createId, formatBytes } from '../utils/format';

const MAX_IMAGE_SIZE_BYTES = 35 * 1024 * 1024; // 35 MB safety guard

export function validateImageFile(file: File): string | null {
  if (!file.type.startsWith('image/')) {
    return `File "${file.name}" bukan gambar yang valid (${file.type || 'tipe tidak diketahui'}).`;
  }
  if (file.size === 0) {
    return `File "${file.name}" kosong (0 B).`;
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return `Ukuran gambar "${file.name}" (${formatBytes(file.size)}) melebihi batas aman 35 MB.`;
  }
  return null;
}

export function loadImageElementFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal memuat gambar di browser.'));
    };
    img.src = url;
  });
}

export async function probeImageDimensions(
  blob: Blob,
): Promise<{ width: number; height: number }> {
  const img = await loadImageElementFromBlob(blob);
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType = 'image/png', quality = 0.94): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Canvas gagal menghasilkan file gambar potongan.'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

export async function detectCollagePanelsFromBlob(
  collageBlob: Blob,
  sensitivity = 60,
): Promise<CollageDetectionResult> {
  const img = await loadImageElementFromBlob(collageBlob);
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;

  const maxAnalysisDim = 1600;
  const scale = Math.min(1, maxAnalysisDim / Math.max(origW, origH));
  const workW = Math.max(1, Math.round(origW * scale));
  const workH = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = workW;
  canvas.height = workH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Konteks Canvas 2D tidak tersedia untuk analisis kolase.');
  }

  ctx.drawImage(img, 0, 0, workW, workH);
  const imageData = ctx.getImageData(0, 0, workW, workH);

  return detectCollagePanelsFromImageData(
    imageData.data,
    workW,
    workH,
    sensitivity,
    origW,
    origH,
  );
}

export async function cropCollageByRects(
  projectId: string,
  collageBlob: Blob,
  rects: CollageCutRect[],
): Promise<{ panels: CutPanelItem[]; blobs: MediaBlobRecord[] }> {
  const img = await loadImageElementFromBlob(collageBlob);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  const panels: CutPanelItem[] = [];
  const blobs: MediaBlobRecord[] = [];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Konteks Canvas 2D tidak tersedia pada browser ini.');
  }

  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i];
    const safeX = Math.max(0, Math.min(srcWidth - 1, Math.round(rect.x)));
    const safeY = Math.max(0, Math.min(srcHeight - 1, Math.round(rect.y)));
    const safeW = Math.max(1, Math.min(srcWidth - safeX, Math.round(rect.width)));
    const safeH = Math.max(1, Math.min(srcHeight - safeY, Math.round(rect.height)));

    canvas.width = safeW;
    canvas.height = safeH;
    ctx.clearRect(0, 0, safeW, safeH);
    ctx.drawImage(img, safeX, safeY, safeW, safeH, 0, 0, safeW, safeH);

    const panelBlob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
    const blobId = createId('panelblob');
    const panelId = createId('panel');

    blobs.push({
      id: blobId,
      projectId,
      kind: 'panel',
      mimeType: panelBlob.type || 'image/jpeg',
      name: `Panel_${String(i + 1).padStart(2, '0')}.jpg`,
      size: panelBlob.size,
      blob: panelBlob,
      createdAt: Date.now(),
    });

    panels.push({
      id: panelId,
      order: i,
      blobId,
      width: safeW,
      height: safeH,
      byteSize: panelBlob.size,
      assignedSceneId: null,
    });
  }

  return { panels, blobs };
}

export async function cropCollageIntoPanels(
  projectId: string,
  collageBlob: Blob,
  gridConfig: CollageGridConfig,
): Promise<{ panels: CutPanelItem[]; blobs: MediaBlobRecord[] }> {
  const dims = await probeImageDimensions(collageBlob);
  const rawRects = computeCollageCropRects(dims.width, dims.height, gridConfig);
  const cutRects: CollageCutRect[] = rawRects.map((r) => ({
    id: createId('rect'),
    ...r,
  }));
  return cropCollageByRects(projectId, collageBlob, cutRects);
}
