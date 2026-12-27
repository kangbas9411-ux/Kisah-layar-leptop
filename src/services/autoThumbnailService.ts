import type { SocialPlatformId } from '../types/studio';
import { blobToBase64 } from '../utils/format';
import { isDefaultPlaceholderTitle } from '../utils/localStudioFallback';
import { loadImageElementFromBlob } from './collageService';

export type ThumbnailAccentTheme = 'crimson' | 'gold' | 'cyan' | 'emerald';

export const THUMBNAIL_THEME_ORDER: ThumbnailAccentTheme[] = [
  'crimson',
  'gold',
  'cyan',
  'emerald',
];

export const THUMBNAIL_THEME_LABELS: Record<ThumbnailAccentTheme, string> = {
  crimson: 'Hook Api Viral',
  gold: 'Hook Emas Epik',
  cyan: 'Hook Misteri Biru',
  emerald: 'Hook Studio Hijau',
};

interface ThemePalette {
  punchStart: string;
  punchMid: string;
  punchEnd: string;
  extrudeDark: string;
  extrudeMid: string;
  slashStart: string;
  slashEnd: string;
  glowCore: string;
  glowOuter: string;
  emberColors: string[];
  smokeTint: string;
  fogBase: string;
}

const THEME_PALETTES: Record<ThumbnailAccentTheme, ThemePalette> = {
  crimson: {
    punchStart: '#FFF566',
    punchMid: '#FFCC00',
    punchEnd: '#FF8800',
    extrudeDark: '#120202',
    extrudeMid: '#6E0A0A',
    slashStart: '#FF1E1E',
    slashEnd: '#B30000',
    glowCore: 'rgba(255, 92, 24, 0.38)',
    glowOuter: 'rgba(180, 20, 20, 0.16)',
    emberColors: ['#FFE082', '#FF9800', '#FF5722', '#FF3D00'],
    smokeTint: 'rgba(18, 32, 62, 0.38)',
    fogBase: '#04070F',
  },
  gold: {
    punchStart: '#FFF799',
    punchMid: '#FACC15',
    punchEnd: '#EA8A00',
    extrudeDark: '#140C02',
    extrudeMid: '#784208',
    slashStart: '#FBBF24',
    slashEnd: '#B45309',
    glowCore: 'rgba(250, 204, 21, 0.35)',
    glowOuter: 'rgba(180, 100, 10, 0.16)',
    emberColors: ['#FEF08A', '#FACC15', '#F59E0B', '#D97706'],
    smokeTint: 'rgba(42, 30, 16, 0.36)',
    fogBase: '#070604',
  },
  cyan: {
    punchStart: '#E0F7FF',
    punchMid: '#38BDF8',
    punchEnd: '#0284C7',
    extrudeDark: '#020B18',
    extrudeMid: '#075985',
    slashStart: '#22D3EE',
    slashEnd: '#0369A1',
    glowCore: 'rgba(56, 189, 248, 0.38)',
    glowOuter: 'rgba(2, 132, 199, 0.18)',
    emberColors: ['#E0F2FE', '#7DD3FC', '#38BDF8', '#0EA5E9'],
    smokeTint: 'rgba(10, 36, 70, 0.44)',
    fogBase: '#030812',
  },
  emerald: {
    punchStart: '#FEF08A',
    punchMid: '#34D399',
    punchEnd: '#059669',
    extrudeDark: '#02140D',
    extrudeMid: '#065F46',
    slashStart: '#34D399',
    slashEnd: '#047857',
    glowCore: 'rgba(16, 185, 129, 0.36)',
    glowOuter: 'rgba(5, 150, 105, 0.16)',
    emberColors: ['#A7F3D0', '#34D399', '#10B981', '#FACC15'],
    smokeTint: 'rgba(8, 42, 34, 0.4)',
    fogBase: '#030B08',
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
  const usableTitle = isDefaultPlaceholderTitle(title) ? '' : title;
  const cleanedTitle = usableTitle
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
    return 'KISAH MENGGETARKAN!';
  }

  if (candidate.includes(':')) {
    const [left, right] = candidate.split(':').map((s) => s.trim());
    const rightWords = right ? right.split(/\s+/).filter(Boolean).length : 0;
    const chosen = right && rightWords >= 2 && rightWords <= 6
      ? right
      : left || right;
    if (chosen) candidate = chosen;
  }

  const words = candidate.split(/\s+/).filter(Boolean);
  return words.slice(0, Math.min(5, words.length)).join(' ').toUpperCase();
}

/**
 * Splits a viral hook phrase into 2 or 3 super-balanced dramatic stacked lines
 * (e.g. "IZRAIL SUDAH DI PINTUMU!" -> ["IZRAIL", "SUDAH", "DI PINTUMU!"]).
 */
export function splitHookLinesForImpact(headline: string): string[] {
  const clean = headline
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  if (!clean) return ['KISAH', 'MENGGETARKAN!'];

  const words = clean.split(' ').filter(Boolean);
  if (words.length <= 1) return words;
  if (words.length === 2) return [words[0], words[1]];
  if (words.length === 3) {
    // Prefer stacking 2 top + 1 big punch or 1 + 1 + 1 for narrow punch
    if (words[2].length <= 6 && words[1].length <= 5) {
      return [words[0], `${words[1]} ${words[2]}`];
    }
    return [words[0], words[1], words[2]];
  }
  if (words.length === 4) {
    // Classic viral hook rhythm: "IZRAIL" / "SUDAH" / "DI PINTUMU!"
    const lastTwo = `${words[2]} ${words[3]}`;
    if (words[0].length + words[1].length <= 10) {
      return [`${words[0]} ${words[1]}`, lastTwo];
    }
    return [words[0], words[1], lastTwo];
  }
  // 5+ words: pack cleanly into 3 punchy lines
  return [
    words.slice(0, 2).join(' '),
    words.slice(2, Math.max(3, words.length - 2)).join(' '),
    words.slice(Math.max(3, words.length - 2)).join(' '),
  ].filter(Boolean);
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
      if (lines.length >= maxLines) break;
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

/** Deterministic PRNG so embers & smoke look identical across renders without flickering. */
function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function drawMoodySmokeAndEmbers(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ThemePalette,
  isPortrait: boolean,
): void {
  const rand = seededRand(width * 31 + height * 17);

  // Soft dramatic smoke wisps behind headline zone
  const smokeCount = 9;
  for (let i = 0; i < smokeCount; i += 1) {
    const cx = isPortrait
      ? rand() * width
      : rand() * width * 0.56;
    const cy = isPortrait
      ? height * (0.48 + rand() * 0.46)
      : rand() * height;
    const r = Math.min(width, height) * (0.18 + rand() * 0.24);
    const g = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
    g.addColorStop(0, palette.smokeTint);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fiery/colored radial back-glow behind the 3D hook text
  const glowCx = isPortrait ? width * 0.5 : width * 0.27;
  const glowCy = isPortrait ? height * 0.72 : height * 0.49;
  const glowR = Math.min(width, height) * 0.52;
  const backGlow = ctx.createRadialGradient(glowCx, glowCy, glowR * 0.05, glowCx, glowCy, glowR);
  backGlow.addColorStop(0, palette.glowCore);
  backGlow.addColorStop(0.55, palette.glowOuter);
  backGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = backGlow;
  ctx.fillRect(0, 0, width, height);

  // Floating glowing ember sparks & micro particles
  const emberCount = 34;
  ctx.save();
  for (let i = 0; i < emberCount; i += 1) {
    const ex = isPortrait
      ? rand() * width
      : rand() * width * 0.68;
    const ey = isPortrait
      ? height * (0.38 + rand() * 0.6)
      : rand() * height;
    const size = 1.6 + rand() * 4.4;
    const color = palette.emberColors[Math.floor(rand() * palette.emberColors.length)];
    const alpha = 0.35 + rand() * 0.6;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = size * 3.5;

    ctx.beginPath();
    if (rand() > 0.45) {
      // Tiny glowing spark dot
      ctx.arc(ex, ey, size * 0.7, 0, Math.PI * 2);
    } else {
      // Drifting tilted ember streak
      ctx.ellipse(ex, ey, size * 1.5, size * 0.45, -0.45 + rand() * 0.4, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  ctx.restore();
}

function drawSharpDiagonalSlash(
  ctx: CanvasRenderingContext2D,
  startX: number,
  y: number,
  slashWidth: number,
  thickness: number,
  palette: ThemePalette,
): void {
  ctx.save();
  ctx.shadowColor = palette.slashStart;
  ctx.shadowBlur = Math.max(8, thickness * 1.2);
  ctx.shadowOffsetY = Math.round(thickness * 0.4);

  const grad = ctx.createLinearGradient(startX, y, startX + slashWidth, y - thickness * 0.4);
  grad.addColorStop(0, palette.slashStart);
  grad.addColorStop(0.7, palette.slashEnd);
  grad.addColorStop(1, 'rgba(255, 40, 40, 0)');
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.moveTo(startX, y + thickness * 0.55);
  ctx.lineTo(startX + slashWidth * 0.88, y - thickness * 0.45);
  ctx.lineTo(startX + slashWidth, y - thickness * 0.12);
  ctx.lineTo(startX + slashWidth * 0.14, y + thickness * 1.05);
  ctx.closePath();
  ctx.fill();

  // Secondary thin speed streak beneath the main slash
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.moveTo(startX + slashWidth * 0.08, y + thickness * 1.35);
  ctx.lineTo(startX + slashWidth * 0.66, y + thickness * 0.72);
  ctx.lineTo(startX + slashWidth * 0.72, y + thickness * 0.88);
  ctx.lineTo(startX + slashWidth * 0.14, y + thickness * 1.6);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function draw3DExtrudedHookLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  isPunchline: boolean,
  palette: ThemePalette,
  align: CanvasTextAlign,
): void {
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const extrudeSteps = Math.max(8, Math.round(fontSize * 0.085));

  // 1. Deep outer ambient drop shadow / fiery rim glow
  ctx.save();
  ctx.shadowColor = isPunchline ? 'rgba(0, 0, 0, 0.95)' : palette.glowCore;
  ctx.shadowBlur = Math.round(fontSize * 0.28);
  ctx.shadowOffsetX = Math.round(extrudeSteps * 0.6);
  ctx.shadowOffsetY = Math.round(extrudeSteps * 0.9);
  ctx.fillStyle = palette.extrudeDark;
  ctx.fillText(text, x, y);
  ctx.restore();

  // 2. Stacked 3D diagonal bevel extrusion (back-to-front crimson -> dark black)
  for (let d = extrudeSteps; d >= 1; d -= 1) {
    const ratio = d / extrudeSteps;
    ctx.fillStyle = ratio > 0.45 ? palette.extrudeDark : palette.extrudeMid;
    ctx.fillText(text, x + d * 0.7, y + d * 0.95);
  }

  // 3. Thick dark outer stroke for razor-sharp pop
  ctx.strokeStyle = '#090304';
  ctx.lineWidth = Math.max(7, Math.round(fontSize * 0.11));
  ctx.strokeText(text, x, y);

  // 4. Inner subtle highlight rim stroke
  ctx.strokeStyle = isPunchline ? '#FFF7B2' : '#FFFFFF';
  ctx.lineWidth = Math.max(1.5, Math.round(fontSize * 0.02));
  ctx.strokeText(text, x, y);

  // 5. Vibrant vertical face gradient (White metallic for top lines, fiery Gold for punchline)
  const faceGrad = ctx.createLinearGradient(0, y - fontSize * 0.48, 0, y + fontSize * 0.48);
  if (isPunchline) {
    faceGrad.addColorStop(0, palette.punchStart);
    faceGrad.addColorStop(0.55, palette.punchMid);
    faceGrad.addColorStop(1, palette.punchEnd);
  } else {
    faceGrad.addColorStop(0, '#FFFFFF');
    faceGrad.addColorStop(0.72, '#F1F5F9');
    faceGrad.addColorStop(1, '#CBD5E1');
  }
  ctx.fillStyle = faceGrad;
  ctx.fillText(text, x, y);
}

function drawFieryCornerSpark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  palette: ThemePalette,
): void {
  ctx.save();
  const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, radius);
  g.addColorStop(0, 'rgba(255, 250, 210, 0.92)');
  g.addColorStop(0.32, palette.glowCore);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  // Sharp flame tongue licks for energetic viral hook vibe
  const rand = seededRand(Math.round(cx + cy));
  for (let i = 0; i < 4; i += 1) {
    const ang = -1.2 + i * 0.35 + rand() * 0.12;
    const len = radius * (0.5 + rand() * 0.42);
    ctx.fillStyle = i % 2 === 0 ? palette.punchStart : palette.slashStart;
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(
      cx + Math.cos(ang - 0.18) * len * 0.6,
      cy + Math.sin(ang - 0.18) * len * 0.6,
      cx + Math.cos(ang) * len,
      cy + Math.sin(ang) * len,
    );
    ctx.quadraticCurveTo(
      cx + Math.cos(ang + 0.18) * len * 0.45,
      cy + Math.sin(ang + 0.18) * len * 0.45,
      cx,
      cy,
    );
    ctx.fill();
  }
  ctx.restore();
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
  const isPortrait = height > width;
  const palette = THEME_PALETTES[params.theme] ?? THEME_PALETTES.crimson;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas tidak tersedia untuk membuat thumbnail otomatis.');
  }

  // 1. Deep cinematic dark background base
  ctx.fillStyle = palette.fogBase;
  ctx.fillRect(0, 0, width, height);

  // 2. Vivid Scene Artwork placed cleanly in the open half (right side for 16:9, upper half for 9:16)
  if (params.sceneImageBlob) {
    const img = await loadImageElementFromBlob(params.sceneImageBlob);
    const iw = img.naturalWidth || img.width || width;
    const ih = img.naturalHeight || img.height || height;

    ctx.save();
    try {
      ctx.filter = 'contrast(1.13) saturate(1.22) brightness(1.0)';
    } catch {
      // older WebView without canvas filter still renders sharply
    }

    if (isPortrait) {
      // Shorts / Reels: dramatic scene across upper ~66% of frame
      const targetH = height * 0.68;
      const scale = Math.max(width / iw, targetH / ih) * 1.04;
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (width - dw) / 2;
      const dy = Math.min(0, (targetH - dh) * 0.35);
      ctx.drawImage(img, dx, dy, dw, dh);
    } else {
      // Landscape 16:9 YouTube: dramatic scene positioned cleanly on the RIGHT ~64%
      const targetW = width * 0.68;
      const scale = Math.max(targetW / iw, height / ih) * 1.05;
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = width - dw + Math.max(0, (dw - targetW) * 0.35);
      const dy = (height - dh) / 2;
      ctx.drawImage(img, dx, dy, dw, dh);
    }
    ctx.restore();

    try {
      img.src = '';
    } catch {
      // ignore
    }
  } else {
    // Dramatic moody studio gradient fallback when no scene image exists yet
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, palette.fogBase);
    bgGrad.addColorStop(0.58, '#10203A');
    bgGrad.addColorStop(1, '#26140F');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
  }

  // 3. Dramatic split shadow fade blending artwork seamlessly into solid dark headline zone
  if (isPortrait) {
    const vFade = ctx.createLinearGradient(0, height * 0.28, 0, height);
    vFade.addColorStop(0, 'rgba(4, 7, 15, 0)');
    vFade.addColorStop(0.32, 'rgba(4, 7, 15, 0.56)');
    vFade.addColorStop(0.56, 'rgba(4, 7, 15, 0.94)');
    vFade.addColorStop(1, palette.fogBase);
    ctx.fillStyle = vFade;
    ctx.fillRect(0, height * 0.28, width, height * 0.72);
  } else {
    const hFade = ctx.createLinearGradient(0, 0, width * 0.72, 0);
    hFade.addColorStop(0, palette.fogBase);
    hFade.addColorStop(0.46, 'rgba(4, 7, 15, 0.94)');
    hFade.addColorStop(0.68, 'rgba(4, 7, 15, 0.62)');
    hFade.addColorStop(1, 'rgba(4, 7, 15, 0)');
    ctx.fillStyle = hFade;
    ctx.fillRect(0, 0, width * 0.72, height);
  }

  // Outer dramatic vignette for cinematic framing
  const edgeVig = ctx.createRadialGradient(
    isPortrait ? width * 0.5 : width * 0.64,
    isPortrait ? height * 0.32 : height * 0.48,
    Math.min(width, height) * 0.28,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.75,
  );
  edgeVig.addColorStop(0, 'rgba(0,0,0,0)');
  edgeVig.addColorStop(1, 'rgba(2, 4, 8, 0.62)');
  ctx.fillStyle = edgeVig;
  ctx.fillRect(0, 0, width, height);

  // 4. Moody smoke wisps, warm glow & floating fiery embers
  drawMoodySmokeAndEmbers(ctx, width, height, palette, isPortrait);

  // 5. MASSIVE 3D Stacked Italicized Hook Headline (exact viral thumbnail energy!)
  const headlineText = (params.headline || 'KISAH MENGGETARKAN!').trim().toUpperCase();
  const lines = splitHookLinesForImpact(headlineText).slice(0, 3);
  const blockMaxW = isPortrait ? width * 0.86 : width * 0.51;
  const blockMaxH = isPortrait ? height * 0.34 : height * 0.72;

  // Measure condensed ultra-heavy impact headline at max readable size
  let fontSize = isPortrait ? Math.round(width * 0.19) : Math.round(height * 0.245);
  const fontFamily = 'Impact, "Arial Black", "Plus Jakarta Sans", system-ui, sans-serif';

  for (let step = 0; step < 12; step += 1) {
    ctx.font = `900 ${fontSize}px ${fontFamily}`;
    const widest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
    const totalH = lines.length * fontSize * 0.96;
    if ((widest <= blockMaxW && totalH <= blockMaxH) || fontSize <= 42) break;
    fontSize = Math.round(fontSize * 0.91);
  }

  ctx.font = `900 ${fontSize}px ${fontFamily}`;
  const lineStep = Math.round(fontSize * 0.96);
  const totalBlockH = lines.length * lineStep;

  ctx.save();
  const anchorX = isPortrait ? width * 0.5 : width * 0.055;
  const anchorY = isPortrait ? height * 0.74 : height * 0.48;
  ctx.translate(anchorX, anchorY);
  // Upward energetic slant (~ -4.8 deg) matching the viral hook poster style
  ctx.rotate(isPortrait ? -0.045 : -0.082);
  // Subtle condensed skew for extra tall punchy Impact presence
  ctx.transform(1, 0, -0.08, 1, 0, 0);

  const align: CanvasTextAlign = isPortrait ? 'center' : 'left';
  const startY = -totalBlockH / 2 + lineStep * 0.48;

  // Subtle corner flame/light flare on upper-right edge of top line
  const topWidth = ctx.measureText(lines[0] || '').width;
  const flareX = isPortrait ? topWidth * 0.48 : topWidth * 0.96;
  drawFieryCornerSpark(ctx, flareX, startY - fontSize * 0.26, fontSize * 0.58, palette);

  lines.forEach((line, idx) => {
    const isPunchline = lines.length > 1 ? idx === lines.length - 1 : true;
    // Slight extra boost on the big yellow punchline / top line
    const y = startY + idx * lineStep;
    draw3DExtrudedHookLine(ctx, line, 0, y, fontSize, isPunchline, palette, align);
  });

  // Sharp diagonal crimson/accent slash sweeping beneath the final punchline
  const lastLine = lines[lines.length - 1] || '';
  const lastLineW = ctx.measureText(lastLine).width;
  const slashStartX = isPortrait ? -lastLineW * 0.48 : 0;
  const slashY = startY + (lines.length - 1) * lineStep + fontSize * 0.52;
  drawSharpDiagonalSlash(
    ctx,
    slashStartX,
    slashY,
    Math.max(lastLineW * 1.04, fontSize * 2.2),
    Math.max(10, Math.round(fontSize * 0.115)),
    palette,
  );

  ctx.restore();

  // 6. Export compressed JPEG under 1.8 MB (YouTube thumbnail max is 2 MB)
  let quality = 0.92;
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
