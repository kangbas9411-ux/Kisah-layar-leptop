import type { SplitMode } from '../types/studio';

/**
 * Splits a story into ordered scene segments without cutting words or sentences mid-thought.
 * Preserves punctuation and original reading order.
 */
export function splitStoryText(
  rawStory: string,
  mode: SplitMode,
  maxChars = 160,
): string[] {
  const normalized = rawStory.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const safeMax = Math.max(40, Math.min(1200, Math.floor(maxChars)));

  if (mode === 'paragraph') {
    const paragraphs = normalized
      .split(/\n\s*\n+/)
      .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
      .filter(Boolean);

    // If single paragraphs exceed a generous limit when user intentionally uses paragraph mode,
    // keep each paragraph intact as requested (never arbitrarily cut a paragraph unless chars mode).
    return paragraphs.length > 0 ? paragraphs : [normalized];
  }

  // Extract sentences cleanly, preserving punctuation (. ! ? … " ” ' ’)
  const sentences = extractSentences(normalized);

  if (mode === 'sentence') {
    return sentences;
  }

  // mode === 'chars': group whole sentences up to safeMax; only if a single sentence itself exceeds safeMax,
  // wrap at clause/word boundaries without ever splitting a word!
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!current) {
      if (sentence.length <= safeMax) {
        current = sentence;
      } else {
        chunks.push(...splitLongSentenceByWords(sentence, safeMax));
      }
      continue;
    }

    const candidate = `${current} ${sentence}`;
    if (candidate.length <= safeMax) {
      current = candidate;
    } else {
      chunks.push(current);
      if (sentence.length <= safeMax) {
        current = sentence;
      } else {
        chunks.push(...splitLongSentenceByWords(sentence, safeMax));
        current = '';
      }
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

export function extractSentences(text: string): string[] {
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const result: string[] = [];
  const sentenceRegex = /[^.!?…]+(?:[.!?…]+["”'’)]*)?|.+$/g;

  for (const para of paragraphs) {
    const matches = para.match(sentenceRegex);
    if (!matches) continue;
    for (const raw of matches) {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (cleaned) {
        result.push(cleaned);
      }
    }
  }

  return result;
}

function splitLongSentenceByWords(sentence: string, maxChars: number): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const parts: string[] = [];
  let line = '';

  for (const word of words) {
    if (!line) {
      line = word;
    } else if (`${line} ${word}`.length <= maxChars) {
      line = `${line} ${word}`;
    } else {
      parts.push(line);
      line = word;
    }
  }

  if (line) {
    parts.push(line);
  }
  return parts;
}
