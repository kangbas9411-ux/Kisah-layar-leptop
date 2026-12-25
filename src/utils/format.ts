import type { AspectRatio } from '../types/studio';

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val.toFixed(exp === 0 ? 0 : 1)} ${units[exp]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSceneFileName(sceneNumber: number, extension: 'mp4' | 'webm'): string {
  const padded = String(Math.max(1, Math.floor(sceneNumber))).padStart(3, '0');
  return `KisahLayar_Adegan_${padded}.${extension}`;
}

export function formatFullVideoFileName(extension: 'mp4' | 'webm'): string {
  return `KisahLayar_Full_Video.${extension}`;
}

export function getVideoDimensions(
  ratio: AspectRatio,
  resolution: '720p' | '1080p',
): { width: number; height: number } {
  const shortSide = resolution === '1080p' ? 1080 : 720;
  const longSide = resolution === '1080p' ? 1920 : 1280;
  switch (ratio) {
    case '9:16':
      return { width: shortSide, height: longSide };
    case '16:9':
      return { width: longSide, height: shortSide };
    case '1:1':
      return { width: shortSide, height: shortSide };
  }
}

export function getDeviceMemoryWarning(totalMediaBytes: number): string | null {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const deviceMemGb = nav?.deviceMemory;
  const totalMb = totalMediaBytes / (1024 * 1024);

  if (deviceMemGb !== undefined && deviceMemGb <= 2 && totalMb > 45) {
    return `Memori perangkat terdeteksi terbatas (~${deviceMemGb} GB RAM) dan total media proyek ${totalMb.toFixed(1)} MB. Gunakan resolusi 720p agar proses ekspor tetap stabil.`;
  }
  if (totalMb > 180) {
    return `Ukuran total aset proyek mencapai ${totalMb.toFixed(1)} MB. Pemrosesan video 1080p dapat memakan memori tinggi di browser.`;
  }
  return null;
}

export function normalizeFileMimeType(
  rawMime: string | null | undefined,
  fileName: string,
): string {
  const baseMime = (rawMime ?? '').split(';')[0].trim().toLowerCase();
  if (baseMime && baseMime.includes('/')) {
    return baseMime;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  // Process in multiples of 3 bytes so intermediate chunks produce no '=' padding.
  const byteStep = 24576; // 3 * 8192
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += byteStep) {
    const slice = bytes.subarray(offset, Math.min(offset + byteStep, bytes.length));
    let binary = '';
    const subStep = 4096;
    for (let i = 0; i < slice.length; i += subStep) {
      const sub = slice.subarray(i, Math.min(i + subStep, slice.length));
      binary += String.fromCharCode(...sub);
    }
    parts.push(btoa(binary));
  }
  return parts.join('');
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return uint8ArrayToBase64(new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = reader.result;
      if (typeof res === 'string') {
        const marker = ';base64,';
        const markerIdx = res.indexOf(marker);
        if (markerIdx >= 0) {
          resolve(res.slice(markerIdx + marker.length));
        } else {
          const commaIdx = res.lastIndexOf(',');
          resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
        }
      } else {
        reject(new Error('Gagal membaca data file menjadi base64.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Gagal membaca file.'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const marker = ';base64,';
  const markerIdx = base64.indexOf(marker);
  const clean = (markerIdx >= 0 ? base64.slice(markerIdx + marker.length) : base64).replace(
    /\s+/g,
    '',
  );
  const byteChars = atob(clean);
  const chunkSize = 8192;
  const byteArrays: BlobPart[] = [];
  for (let offset = 0; offset < byteChars.length; offset += chunkSize) {
    const slice = byteChars.slice(offset, offset + chunkSize);
    const bytes = new Uint8Array(slice.length);
    for (let i = 0; i < slice.length; i += 1) {
      bytes[i] = slice.charCodeAt(i);
    }
    byteArrays.push(bytes);
  }
  return new Blob(byteArrays, { type: mimeType });
}

