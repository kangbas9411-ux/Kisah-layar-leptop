import type {
  CollageCutRect,
  CollageGridConfig,
  CutPanelItem,
  MediaBlobRecord,
} from '../types/studio';
import {
  detectCollagePanelsFromImageData,
  type CollageDetectionResult,
  type DetectCollageOptions,
} from '../utils/collageDetector';
import { computeCollageCropRects } from '../utils/collageMath';
import { createId, formatBytes } from '../utils/format';

const MAX_IMAGE_SIZE_BYTES = 35 * 1024 * 1024; // 35 MB safety guard

export interface CropCollageOptions {
  categoryId?: string | null;
  categoryName?: string | null;
  startOrder?: number;
  outputTarget?: { width: number; height: number; fit?: 'cover' | 'contain' } | null;
}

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

function canvasToBlob(canvas: HTMLCanvasElement, mimeType = 'image/jpeg', quality = 0.94): Promise<Blob> {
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
  options?: DetectCollageOptions,
): Promise<CollageDetectionResult> {
  const img = await loadImageElementFromBlob(collageBlob);
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;

  // Higher analysis resolution keeps thin 1-3px white divider lines razor-sharp
  const maxAnalysisDim = 2400;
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

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, workW, workH);
  const imageData = ctx.getImageData(0, 0, workW, workH);

  return detectCollagePanelsFromImageData(
    imageData.data,
    workW,
    workH,
    sensitivity,
    origW,
    origH,
    options,
  );
}

export async function cropCollageByRects(
  projectId: string,
  collageBlob: Blob,
  rects: CollageCutRect[],
  options?: CropCollageOptions,
): Promise<{ panels: CutPanelItem[]; blobs: MediaBlobRecord[] }> {
  const img = await loadImageElementFromBlob(collageBlob);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  const panels: CutPanelItem[] = [];
  const blobs: MediaBlobRecord[] = [];
  const startOrder = options?.startOrder ?? 0;
  const outputTarget = options?.outputTarget ?? null;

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

    let outW = safeW;
    let outH = safeH;

    if (outputTarget && outputTarget.width >= 32 && outputTarget.height >= 32) {
      outW = Math.round(outputTarget.width);
      outH = Math.round(outputTarget.height);
      canvas.width = outW;
      canvas.height = outH;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (outputTarget.fit === 'contain') {
        const scale = Math.min(outW / safeW, outH / safeH);
        const dw = Math.round(safeW * scale);
        const dh = Math.round(safeH * scale);
        const dx = Math.round((outW - dw) / 2);
        const dy = Math.round((outH - dh) / 2);
        ctx.drawImage(img, safeX, safeY, safeW, safeH, dx, dy, dw, dh);
      } else {
        // Cover-fit exact pixel output (e.g. 640×450 or 1280×720) centered cleanly
        const srcRatio = safeW / safeH;
        const dstRatio = outW / outH;
        let sx = safeX;
        let sy = safeY;
        let sw = safeW;
        let sh = safeH;
        if (srcRatio > dstRatio) {
          sw = Math.round(safeH * dstRatio);
          sx = Math.round(safeX + (safeW - sw) / 2);
        } else if (srcRatio < dstRatio) {
          sh = Math.round(safeW / dstRatio);
          sy = Math.round(safeY + (safeH - sh) / 2);
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      }
    } else {
      canvas.width = outW;
      canvas.height = outH;
      ctx.clearRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, safeX, safeY, safeW, safeH, 0, 0, outW, outH);
    }

    const panelBlob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
    const blobId = createId('panelblob');
    const panelId = createId('panel');
    const labelPrefix = options?.categoryName
      ? `${options.categoryName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_`
      : '';

    blobs.push({
      id: blobId,
      projectId,
      kind: 'panel',
      mimeType: panelBlob.type || 'image/jpeg',
      name: `${labelPrefix}Panel_${String(startOrder + i + 1).padStart(2, '0')}.jpg`,
      size: panelBlob.size,
      blob: panelBlob,
      createdAt: Date.now(),
    });

    panels.push({
      id: panelId,
      order: startOrder + i,
      blobId,
      width: outW,
      height: outH,
      byteSize: panelBlob.size,
      assignedSceneId: null,
      categoryId: options?.categoryId ?? null,
      categoryName: options?.categoryName ?? null,
    });
  }

  return { panels, blobs };
}

export async function cropCollageIntoPanels(
  projectId: string,
  collageBlob: Blob,
  gridConfig: CollageGridConfig,
  options?: CropCollageOptions,
): Promise<{ panels: CutPanelItem[]; blobs: MediaBlobRecord[] }> {
  const dims = await probeImageDimensions(collageBlob);
  const rawRects = computeCollageCropRects(dims.width, dims.height, gridConfig);
  const cutRects: CollageCutRect[] = rawRects.map((r) => ({
    id: createId('rect'),
    ...r,
  }));
  return cropCollageByRects(projectId, collageBlob, cutRects, options);
}
