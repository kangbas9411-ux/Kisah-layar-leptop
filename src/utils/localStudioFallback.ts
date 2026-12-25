import type { BackgroundMusicMood, SocialPlatformId } from '../types/studio';
import { splitStoryText } from '../utils/storySplitter';

export interface LocalGeneratedSceneScript {
  sceneNumber: number;
  narrationText: string;
  subtitleText: string;
}

export interface LocalGeneratedAutoNarrationResult {
  title: string;
  recommendedMood: BackgroundMusicMood;
  scenes: LocalGeneratedSceneScript[];
  source: 'local_web';
}

export interface LocalYouTubeSeoResult {
  title: string;
  description: string;
  tags: string;
  thumbnailHeadline: string;
  recommendedSceneNumber: number;
  source: 'local_web';
}

const STOP_WORDS_ID = new Set([
  'dan', 'yang', 'di', 'ke', 'dari', 'ini', 'itu', 'untuk', 'dengan', 'pada', 'adalah',
  'atau', 'juga', 'akan', 'tidak', 'bisa', 'saat', 'dalam', 'mereka', 'kami', 'kita',
  'saya', 'aku', 'dia', 'ia', 'nya', 'pun', 'lah', 'sebagai', 'sebuah', 'seorang',
  'oleh', 'karena', 'agar', 'supaya', 'namun', 'tetapi', 'tapi', 'bahwa', 'jadi',
  'sudah', 'telah', 'masih', 'lebih', 'sangat', 'harus', 'dapat', 'ada', 'lagi',
  'hanya', 'sampai', 'ketika', 'setelah', 'sebelum', 'tentang', 'bila', 'jika',
  'kalau', 'maka', 'lalu', 'kemudian', 'sedang', 'paling', 'saja', 'bukan',
]);

function detectMoodFromText(text: string): BackgroundMusicMood {
  const lower = text.toLowerCase();
  if (/(sedih|tangis|rindu|duka|kecewa|hilang|perpisahan|sendiri|air mata)/.test(lower)) {
    return 'sedih';
  }
  if (/(tegang|misteri|gelap|bayangan|bahaya|teror|rahasia|panik|takut|kejar)/.test(lower)) {
    return 'tegang';
  }
  if (/(epik|perang|pahlawan|kerajaan|legenda|bangkit|juang|kemenangan|petualangan|langit)/.test(lower)) {
    return 'epik';
  }
  if (/(ceria|bahagia|tertawa|senang|pesta|indah|sukses|semangat|lucu|harapan)/.test(lower)) {
    return 'ceria';
  }
  return 'damai';
}

function extractTopKeywords(text: string, maxCount = 8): string[] {
  const counts = new Map<string, number>();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s\u00C0-\u024F]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS_ID.has(w));

  for (const w of words) {
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxCount)
    .map(([word]) => word);
}

function clampSentence(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.5 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

/**
 * Splits a prompt/story cleanly into exactly `sceneCount` Indonesian narration + subtitle entries
 * for laptop browser usage when no native Gemini bridge is attached.
 */
export function generateLocalAutoNarration(params: {
  prompt: string;
  style: string;
  sceneCount: number;
  existingNarrations: string[];
}): LocalGeneratedAutoNarrationResult {
  const count = Math.max(1, Math.min(60, Math.floor(params.sceneCount)));
  const sourceText =
    params.prompt.trim() ||
    params.existingNarrations.filter(Boolean).join('\n\n').trim() ||
    'Sebuah kisah inspiratif penuh makna yang layak disimak dari awal hingga akhir.';

  let segments = splitStoryText(sourceText, 'sentence');
  if (segments.length < count) {
    // Further split long sentences by clauses (comma/semicolon/colon) or words
    const expanded: string[] = [];
    for (const seg of segments) {
      const clauses = seg
        .split(/(?<=[,;:])\s+/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (clauses.length > 1) {
        expanded.push(...clauses);
      } else {
        expanded.push(seg);
      }
    }
    segments = expanded;
  }

  while (segments.length < count) {
    // Split longest segment in half at a word boundary
    let longestIdx = 0;
    for (let i = 1; i < segments.length; i += 1) {
      if (segments[i].length > segments[longestIdx].length) {
        longestIdx = i;
      }
    }
    const longest = segments[longestIdx];
    const words = longest.split(/\s+/).filter(Boolean);
    if (words.length >= 6) {
      const mid = Math.ceil(words.length / 2);
      const left = words.slice(0, mid).join(' ');
      const right = words.slice(mid).join(' ');
      segments.splice(longestIdx, 1, left, right);
    } else {
      break;
    }
  }

  const buckets: string[] = [];
  if (segments.length >= count) {
    for (let i = 0; i < count; i += 1) {
      const start = Math.floor((i * segments.length) / count);
      const end = Math.floor(((i + 1) * segments.length) / count);
      buckets.push(segments.slice(start, Math.max(start + 1, end)).join(' ').trim());
    }
  } else {
    for (let i = 0; i < count; i += 1) {
      if (i < segments.length) {
        buckets.push(segments[i]);
      } else if (params.existingNarrations[i]?.trim()) {
        buckets.push(params.existingNarrations[i].trim());
      } else if (i === count - 1) {
        buckets.push('Dan kisah ini pun meninggalkan pesan mendalam bagi siapa saja yang menyimaknya.');
      } else {
        buckets.push(
          `Adegan ${i + 1}: Perjalanan berlanjut mengikuti alur cerita "${clampSentence(sourceText, 60)}".`,
        );
      }
    }
  }

  const scenes: LocalGeneratedSceneScript[] = buckets.map((text, idx) => {
    const narrationText = text.replace(/\s+/g, ' ').trim();
    const subtitleText = clampSentence(narrationText, 92);
    return {
      sceneNumber: idx + 1,
      narrationText,
      subtitleText,
    };
  });

  return {
    title: clampSentence(sourceText, 70),
    recommendedMood: detectMoodFromText(`${sourceText} ${params.style}`),
    scenes,
    source: 'local_web',
  };
}

/**
 * Generates clean Indonesian YouTube / Shorts / Facebook SEO title, description, tags,
 * and thumbnail headline locally in the laptop browser.
 */
export function generateLocalYouTubeSeo(params: {
  projectTitle: string;
  platform: SocialPlatformId;
  style?: string;
  rawStory?: string;
  aiPrompt?: string;
  narrations: string[];
}): LocalYouTubeSeoResult {
  const joinedNarrations = params.narrations
    .map((n) => n.trim())
    .filter(Boolean)
    .join(' ');
  const combined = [params.aiPrompt ?? '', params.rawStory ?? '', joinedNarrations]
    .filter(Boolean)
    .join(' ')
    .trim();

  const keywords = extractTopKeywords(`${params.projectTitle} ${combined}`, 8);
  const baseTitle = (params.projectTitle || 'Kisah Inspiratif').trim();
  const isShorts = params.platform === 'youtube_shorts';
  const isFb = params.platform === 'facebook';

  const firstSentence = splitStoryText(joinedNarrations || params.rawStory || baseTitle, 'sentence')[0] ?? baseTitle;
  const titleSeed =
    baseTitle.toLowerCase() === 'proyek baru' || baseTitle.length < 6
      ? firstSentence
      : baseTitle;
  const rawSeoTitle = isShorts
    ? `${clampSentence(titleSeed, 82)} #Shorts`
    : clampSentence(titleSeed, 95);

  const summary = clampSentence(
    joinedNarrations || params.rawStory || params.aiPrompt || `Saksikan kisah ${baseTitle} selengkapnya di video ini.`,
    360,
  );

  const hashtags = [
    ...keywords.slice(0, 4).map((k) => `#${k.replace(/[^a-z0-9]/gi, '')}`),
    isShorts ? '#Shorts' : isFb ? '#VideoFacebook' : '#KisahLayar',
    '#CeritaIndonesia',
  ].join(' ');

  const cta = isShorts
    ? 'Suka kisah ini? Like, komentar, dan subscribe untuk cerita pendek berikutnya!'
    : isFb
      ? 'Bagikan video ini jika bermanfaat dan tulis pendapat Anda di kolom komentar.'
      : 'Jangan lupa Like, Komentar, Bagikan, dan Subscribe agar tidak ketinggalan kisah menarik berikutnya!';

  const description = `${summary}\n\n${cta}\n\n${hashtags}`;
  const defaultTags = [
    'kisah inspiratif',
    'cerita indonesia',
    'kisah layar',
    isShorts ? 'youtube shorts' : isFb ? 'video facebook' : 'youtube indonesia',
    ...(params.style && params.style !== 'Otomatis' ? [params.style.toLowerCase()] : []),
    ...keywords,
  ];
  const tags = Array.from(new Set(defaultTags)).slice(0, 15).join(', ');

  const hookWords = (titleSeed || baseTitle)
    .replace(/[#@]\S+/g, '')
    .replace(/[^a-zA-Z0-9\s\u00C0-\u024F]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join(' ')
    .toUpperCase();

  return {
    title: rawSeoTitle.slice(0, 100),
    description,
    tags,
    thumbnailHeadline: hookWords || 'KISAH TERBARU',
    recommendedSceneNumber: 1,
    source: 'local_web',
  };
}
