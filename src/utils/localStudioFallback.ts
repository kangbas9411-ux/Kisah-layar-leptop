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

const PLACEHOLDER_TITLES = new Set([
  'kisah pertamaku',
  'proyek baru',
  'proyek tanpa judul',
  'untitled',
  'untitled project',
  'cerita baru',
  'kisah baru',
  'video baru',
  'draft',
  'draf',
]);

const DRAMATIC_HOOK_REGEX =
  /(izrail|malaikat|maut|kematian|mati|wafat|sakaratul|surga|neraka|kiamat|azab|rahmat|dosa|pahala|doa|taubat|allah|tuhan|nabi|rasul|orang saleh|langit|bumi|menangis|tangis|berpesta|menyambut|rahasia|misteri|terungkap|ternyata|mengejutkan|tiba-tiba|mendadak|keajaiban|takdir|akhir|pesan|pintu|bayangan|malam|gelap|api|cahaya|tangisan|air mata|nyata|kisah|fakta|pernah|jangan|wajib|mengapa|kenapa|siapa)/i;

/**
 * Checks whether a project name is still a default placeholder (e.g. "Kisah Pertamaku")
 * that should be replaced by a smart story-matched YouTube title.
 */
export function isDefaultPlaceholderTitle(raw?: string | null): boolean {
  const cleaned = (raw ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 4) return true;
  if (PLACEHOLDER_TITLES.has(cleaned)) return true;
  return /^(kisah pertama|proyek|project|video|cerita|draf|draft)\s*\d*$/i.test(cleaned);
}

function scoreSentenceForHook(sentence: string, index: number): number {
  const words = sentence.split(/\s+/).filter(Boolean);
  let score = 0;

  // Prefer punchy, readable lengths for a title/hook
  if (words.length >= 4 && words.length <= 12) score += 26;
  else if (words.length >= 3 && words.length <= 16) score += 14;
  else if (words.length < 3) score -= 10;

  // Emotional / dramatic keywords
  const matches = sentence.match(new RegExp(DRAMATIC_HOOK_REGEX.source, 'gi'));
  if (matches) score += Math.min(40, matches.length * 14);

  // Exclamation or question marks indicate tension / curiosity
  if (sentence.includes('!')) score += 14;
  if (sentence.includes('?')) score += 16;

  // Slight bonus for opening hook (first 2 scenes)
  if (index === 0) score += 10;
  else if (index === 1) score += 5;

  return score;
}

export function pickMostDramaticSentence(candidates: string[]): string {
  const cleanSentences = candidates
    .flatMap((block) => splitStoryText(block.trim(), 'sentence'))
    .map((s) =>
      s
        .replace(/[#@]\S+/g, '')
        .replace(/^adegan\s*\d+\s*[:.-]\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((s) => s.split(/\s+/).length >= 3);

  if (cleanSentences.length === 0) return '';

  let best = cleanSentences[0];
  let bestScore = -999;
  cleanSentences.forEach((sentence, idx) => {
    const sc = scoreSentenceForHook(sentence, idx);
    if (sc > bestScore) {
      bestScore = sc;
      best = sentence;
    }
  });
  return best;
}

function toTitleCaseId(raw: string): string {
  const minor = new Set(['di', 'ke', 'dari', 'dan', 'yang', 'atau', 'untuk', 'pada', 'dengan', 'saat', 'akan', 'dalam']);
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/**
 * Derives a gripping, story-matched Indonesian YouTube title from narration text,
 * strictly avoiding generic placeholders like "Kisah Pertamaku".
 */
export function deriveSmartStoryTitle(params: {
  projectTitle?: string;
  platform: SocialPlatformId;
  rawStory?: string;
  aiPrompt?: string;
  narrations: string[];
}): string {
  const cleanProjectTitle = (params.projectTitle ?? '').trim();
  const isPlaceholder = isDefaultPlaceholderTitle(cleanProjectTitle);
  const isShorts = params.platform === 'youtube_shorts';

  const storyBlocks = [
    ...params.narrations.map((n) => n.trim()).filter(Boolean),
    (params.rawStory ?? '').trim(),
    (params.aiPrompt ?? '').trim(),
  ].filter(Boolean);

  const dramatic = pickMostDramaticSentence(storyBlocks);

  let chosen = '';
  if (!isPlaceholder && cleanProjectTitle.length >= 6) {
    chosen = cleanProjectTitle;
  } else if (dramatic) {
    // Strip trailing period for crisp YouTube title style, keep ! or ?
    const trimmed = dramatic.replace(/\.+$/, '').trim();
    chosen = toTitleCaseId(trimmed);
  } else if (storyBlocks.length > 0) {
    chosen = toTitleCaseId(clampSentence(storyBlocks[0], 78).replace(/\.+$/, ''));
  } else {
    chosen = isShorts ? 'Kisah Singkat yang Menyentuh Hati' : 'Kisah Nyata yang Menggetarkan Hati';
  }

  const maxLen = isShorts ? 88 : 96;
  const clamped = clampSentence(chosen, maxLen).replace(/[,;:\s]+$/, '').trim();
  if (isShorts && !/#shorts/i.test(clamped)) {
    return `${clampSentence(clamped, 88)} #Shorts`.slice(0, 100);
  }
  return clamped.slice(0, 100);
}

/**
 * Derives a super-short, high-impact 2–4 word viral hook headline (like "IZRAIL SUDAH DI PINTUMU!")
 * designed for dramatic 3D stacked thumbnails.
 */
export function deriveSmartHookHeadline(
  title: string,
  narrations: string[] = [],
  rawStory = '',
): string {
  const usableTitle = isDefaultPlaceholderTitle(title) ? '' : title;
  const blocks = [
    usableTitle,
    ...narrations.map((n) => n.trim()).filter(Boolean),
    rawStory.trim(),
  ].filter(Boolean);

  const bestSentence = usableTitle
    ? usableTitle
    : pickMostDramaticSentence(blocks);

  let fromColon = false;
  let candidateSentence = bestSentence;
  if (candidateSentence.includes(':')) {
    const [left, right] = candidateSentence.split(':').map((s) => s.trim());
    const rightWords = right ? right.split(/\s+/).filter(Boolean).length : 0;
    if (right && rightWords >= 2 && rightWords <= 6) {
      candidateSentence = right;
      fromColon = true;
    } else if (left) {
      candidateSentence = left;
    }
  }

  const cleaned = candidateSentence
    .replace(/#[^\s#]+/g, ' ')
    .replace(/^adegan\s*\d+\s*[:.-]\s*/i, '')
    .replace(/[^\p{L}\p{N}\s!?-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'KISAH MENGGETARKAN!';

  const rawWords = cleaned.split(/\s+/).filter(Boolean);
  // Drop soft leading filler words so the hook hits hard on word #1
  const fillers = new Set(['dan', 'yang', 'lalu', 'kemudian', 'ketika', 'saat', 'pada', 'adalah', 'sebuah', 'seorang', 'bahwa', 'ternyata']);
  let start = 0;
  while (start < rawWords.length - 2 && fillers.has(rawWords[start].toLowerCase())) {
    start += 1;
  }
  const maxWords = fromColon ? 5 : 4;
  const sliced = rawWords.slice(start, start + Math.min(maxWords, rawWords.length - start));
  let phrase = sliced.join(' ').trim();

  // Keep exclamation punchy for generated story hooks; preserve clean colon-subtitle headlines as-is
  phrase = phrase.replace(/[,:;.-]+$/, '').trim().toUpperCase();
  if (!fromColon && phrase && !/[!?]$/.test(phrase)) {
    phrase = `${phrase}!`;
  }
  return phrase || 'KISAH MENGGETARKAN!';
}

/**
 * Generates clean Indonesian YouTube / Shorts / Facebook SEO title, description, tags,
 * and viral thumbnail hook headline locally in the laptop browser.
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

  const smartTitle = deriveSmartStoryTitle({
    projectTitle: params.projectTitle,
    platform: params.platform,
    rawStory: params.rawStory,
    aiPrompt: params.aiPrompt,
    narrations: params.narrations,
  });

  const keywords = extractTopKeywords(
    `${isDefaultPlaceholderTitle(params.projectTitle) ? smartTitle : params.projectTitle} ${combined}`,
    8,
  );
  const isShorts = params.platform === 'youtube_shorts';
  const isFb = params.platform === 'facebook';

  const summary = clampSentence(
    joinedNarrations || params.rawStory || params.aiPrompt || `Saksikan ${smartTitle} selengkapnya di video ini.`,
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

  const hookWords = deriveSmartHookHeadline(
    smartTitle,
    params.narrations,
    params.rawStory,
  );

  // Pick the most dramatic scene index for the thumbnail background
  let recommendedSceneNumber = 1;
  let bestSceneScore = -999;
  params.narrations.forEach((n, idx) => {
    const sc = scoreSentenceForHook(n.trim(), idx);
    if (sc > bestSceneScore && n.trim().length > 0) {
      bestSceneScore = sc;
      recommendedSceneNumber = idx + 1;
    }
  });

  return {
    title: smartTitle.slice(0, 100),
    description,
    tags,
    thumbnailHeadline: hookWords,
    recommendedSceneNumber,
    source: 'local_web',
  };
}

