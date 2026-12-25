import type { SocialPlatformId } from '../types/studio';
import { blobToBase64 } from '../utils/format';
import { loadImageElementFromBlob } from './collageService';

export type ThumbnailAccentTheme = 'gold' | 'crimson' | 'cyan' | 'emerald';

export const THUMBNAIL_THEME_ORDER: ThumbnailAccentTheme[] = [
  'gold',
  'crimson',
  'cyan',
  'emerald',
];

export const THUMBNAIL_THEME_LABELS: Record<ThumbnailAccentTheme, string> = {
  gold: 'Emas Epik',
  crimson: 'Merah Viral',
  cyan: 'Biru Neon',
  emerald: 'Hijau Studio',
};

interface ThemePalette {
  highlight: string;
  badgeBg: string;
  badgeText: string;
  glow: string;
  strip: string;
}

const THEME_PALETTES: Record<ThumbnailAccentTheme, ThemePalette> = {
  gold: {
    highlight: '#FACC15',
    badgeBg: '#EAB308',
    badgeText: '#090D0B',
    glow: 'rgba(250, 204, 21, 0.34)',
    strip: '#FACC15',
  },
  crimson: {
    highlight: '#FDA4AF',
    badgeBg: '#EF4444',
    badgeText: '#FFFFFF',
    glow: 'rgba(239, 68, 68, 0.36)',
    strip: '#EF4444',
  },
  cyan: {
    highlight: '#38BDF8',
    badgeBg: '#0EA5E9',
    badgeText: '#FFFFFF',
    glow: 'rgba(56, 189, 248, 0.34)',
    strip: '#38BDF8',
  },
  emerald: {
    highlight: '#4ADE80',
    badgeBg: '#10B981',
    badgeText: '#042F1E',
    glow: 'rgba(16, 185, 129, 0.34)',
    strip: '#34D399',
  },
};

export function getThumbnailDimensions(
  platform: SocialPlatformId,
  facebookMode: 'feed' | 'reels',
): { width: number; height: number } {
  if (platform === 'youtube_shorts' || (platform === 'facebook' && facebookMode === 'reels')) {
    return { width: 720, height: 1280 };
  }
  if (platform === 'facebook') {
    return { width: 1080, height: 1080 };
  }
  return { width: 1280, height: 720 };
}

export function deriveThumbnailHook(title: string, narrations: string[] = []): string {
  const cleanedTitle = title
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s:!?,-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let candidate = cleanedTitle;
  if (!candidate) {
    const firstNarration = narrations.find((n) => n.trim().length > 0)?.trim() ?? '';
    candidate = firstNarration
      .replace(/#[^\s#]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s:!?,-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (!candidate) {
    return 'KISAH INSPIRATIF';
  }

  // If title has a colon (e.g. "Kisah Isra Mikraj: Rahasia 7 Langit"), pick the stronger concise half
  if (candidate.includes(':')) {
    const [left, right] = candidate.split(':').map((s) => s.trim());
    const chosen = right && right.split(/\s+/).length >= 2 && right.split(/\s+/).length <= 6
      ? right
      : left || right;
    if (chosen) candidate = chosen;
  }

  const words = candidate.split(/\s+/).filter(Boolean);
  const picked = words.slice(0, Math.min(5, words.length)).join(' ');
  return picked.toUpperCase();
}

export function wrapThumbnailLines(
  headline: string,
  maxWidth: number,
  measureWidth: (text: string) => number,
  maxLines = 3,
): string[] {
  const clean = headline.trim().replace(/\s+/g, ' ');
  if (!clean) return [];

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (!current || measureWidth(next) <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) {
        break;
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    const lastIdx = lines.length - 1;
    const merged = `${lines[lastIdx]} ${current}`;
    lines[lastIdx] = measureWidth(merged) <= maxWidth * 1.08 ? merged : lines[lastIdx];
  }

  return lines.slice(0, maxLines);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export interface AutoThumbnailOutput {
  blob: Blob;
  base64: string;
  mimeType: 'image/jpeg';
  sizeBytes: number;
  width: number;
  height: number;
}

export async function renderAutoThumbnailBlob(params: {
  headline: string;
  sceneImageBlob?: Blob | null;
  platform: SocialPlatformId;
  facebookMode: 'feed' | 'reels';
  theme: ThumbnailAccentTheme;
  badgeText?: string;
}): Promise<AutoThumbnailOutput> {
  const { width, height } = getThumbnailDimensions(params.platform, params.facebookMode);
  const palette = THEME_PALETTES[params.theme];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas tidak tersedia untuk membuat thumbnail otomatis.');
  }

  // 1. Background: scene image (cover) or rich studio gradient
  if (params.sceneImageBlob) {
    const img = await loadImageElementFromBlob(params.sceneImageBlob);
    const iw = img.naturalWidth || img.width || width;
    const ih = img.naturalHeight || img.height || height;
    const scale = Math.max(width / iw, height / ih) * 1.04;
    const drawW = iw * scale;
    const drawH = ih * scale;
    const drawX = (width - drawW) / 2;
    const drawY = (height - drawH) / 2;

    ctx.fillStyle = '#070B0E';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    try {
      img.src = '';
    } catch {
      // ignore
    }
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#0B161A');
    bgGrad.addColorStop(0.55, '#111F28');
    bgGrad.addColorStop(1, '#070B0E');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
  }

  // 2. Top soft vignette + bottom dramatic dark scrim for crisp text legibility
  const topScrim = ctx.createLinearGradient(0, 0, 0, height * 0.34);
  topScrim.addColorStop(0, 'rgba(4, 7, 10, 0.56)');
  topScrim.addColorStop(1, 'rgba(4, 7, 10, 0)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, width, height * 0.34);

  const bottomScrim = ctx.createLinearGradient(0, height * 0.34, 0, height);
  bottomScrim.addColorStop(0, 'rgba(4, 7, 10, 0)');
  bottomScrim.addColorStop(0.46, 'rgba(4, 7, 10, 0.62)');
  bottomScrim.addColorStop(0.82, 'rgba(4, 7, 10, 0.90)');
  bottomScrim.addColorStop(1, 'rgba(3, 5, 8, 0.96)');
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, height * 0.34, width, height * 0.66);

  // Subtle accent glow at bottom center
  const glowGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.88,
    width * 0.04,
    width * 0.5,
    height * 0.88,
    width * 0.65,
  );
  glowGrad.addColorStop(0, palette.glow);
  glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glowGrad;
  ctx.fillRect(0, height * 0.45, width, height * 0.55);

  // 3. Subtle studio inner frame + bottom accent strip
  const pad = Math.round(Math.min(width, height) * 0.045);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = Math.max(2, Math.round(Math.min(width, height) * 0.004));
  drawRoundedRectPath(ctx, pad * 0.45, pad * 0.45, width - pad * 0.9, height - pad * 0.9, 18);
  ctx.stroke();

  const stripH = Math.max(8, Math.round(height * 0.012));
  ctx.fillStyle = palette.strip;
  ctx.fillRect(0, height - stripH, width, stripH);

  // 4. Platform / story badge in top-left
  const defaultBadge =
    params.platform === 'youtube_shorts'
      ? 'SHORTS'
      : params.platform === 'facebook' && params.facebookMode === 'reels'
        ? 'REELS'
        : 'KISAH PILIHAN';
  const badgeLabel = (params.badgeText || defaultBadge).trim().toUpperCase();
  const badgeFontPx = Math.round(Math.min(width, height) * 0.034);
  ctx.font = `800 ${badgeFontPx}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const badgeTextW = ctx.measureText(badgeLabel).width;
  const badgePadX = Math.round(badgeFontPx * 0.72);
  const badgeH = Math.round(badgeFontPx * 1.65);
  const badgeW = Math.round(badgeTextW + badgePadX * 2);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = palette.badgeBg;
  drawRoundedRectPath(ctx, pad, pad, badgeW, badgeH, Math.round(badgeH / 2));
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = palette.badgeText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeLabel, pad + badgeW / 2, pad + badgeH / 2 + 1);

  // 5. Bold high-contrast YouTube headline typography
  const headlineText = (params.headline || 'KISAH INSPIRATIF').trim().toUpperCase();
  const isPortrait = height > width;
  const baseFontSize = isPortrait
    ? Math.round(width * 0.095)
    : Math.round(Math.min(width, height) * 0.112);

  const maxTextW = width - pad * 2;
  let fontSize = baseFontSize;
  let lines: string[] = [];

  for (let step = 0; step < 4; step += 1) {
    ctx.font = `900 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    lines = wrapThumbnailLines(headlineText, maxTextW, (t) => ctx.measureText(t).width, 3);
    const widest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
    if (widest <= maxTextW || fontSize <= 36) break;
    fontSize = Math.round(fontSize * 0.88);
  }

  const lineHeight = Math.round(fontSize * 1.15);
  const totalBlockH = lines.length * lineHeight;
  const bottomSafeMargin = isPortrait ? Math.round(height * 0.11) : Math.round(height * 0.075);
  const startY = height - bottomSafeMargin - totalBlockH + lineHeight * 0.5;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  lines.forEach((line, idx) => {
    const y = startY + idx * lineHeight;
    const isHighlightLine = lines.length > 1 ? idx === lines.length - 1 : false;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
    ctx.shadowBlur = Math.round(fontSize * 0.24);
    ctx.shadowOffsetY = Math.round(fontSize * 0.08);
    ctx.strokeStyle = '#05080A';
    ctx.lineWidth = Math.max(8, Math.round(fontSize * 0.18));
    ctx.strokeText(line, width / 2, y);
    ctx.restore();

    ctx.fillStyle = isHighlightLine ? palette.highlight : '#FFFFFF';
    ctx.fillText(line, width / 2, y);
  });

  // 6. Export compressed JPEG under 1.8 MB (YouTube thumbnail max is 2 MB)
  let quality = 0.9;
  let outBlob: Blob | null = null;
  while (quality >= 0.52) {
    outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    );
    if (outBlob && outBlob.size <= 1_800_000) break;
    quality -= 0.1;
  }

  canvas.width = 0;
  canvas.height = 0;

  if (!outBlob) {
    throw new Error('Gagal menghasilkan gambar thumbnail JPEG.');
  }

  const base64 = await blobToBase64(outBlob);
  return {
    blob: outBlob,
    base64,
    mimeType: 'image/jpeg',
    sizeBytes: outBlob.size,
    width,
    height,
  };
}
