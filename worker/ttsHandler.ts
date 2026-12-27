export interface TtsWorkerEnv {
  GEMINI_API_KEY?: string;
}

const MAX_TEXT_LENGTH = 2500;
const GOOGLE_TTS_CHUNK_LIMIT = 180;
const GEMINI_TTS_MODELS = [
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts',
];

function corsHeaders(extra: Record<string, string> = {}): Headers {
  const headers = new Headers(extra);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  headers.set('Access-Control-Expose-Headers', 'X-TTS-Engine, X-TTS-Sample-Rate');
  return headers;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    }),
  });
}

function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isWavBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  );
}

function wrapPcm16AsWav(pcmBytes: Uint8Array, sampleRate = 24_000): Uint8Array {
  const channels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataSize = pcmBytes.length;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  wav.set(pcmBytes, 44);
  return wav;
}

export function splitIndonesianTextForTts(text: string, maxLen = GOOGLE_TTS_CHUNK_LIMIT): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxLen) return [normalized];

  const sentences = normalized
    .split(/(?<=[.!?;:,])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const pushWordSplit = (segment: string) => {
    const words = segment.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      if (!line) {
        line = word;
      } else if (line.length + 1 + word.length <= maxLen) {
        line = `${line} ${word}`;
      } else {
        chunks.push(line);
        line = word;
      }
    }
    if (line) chunks.push(line);
  };

  for (const sentence of sentences) {
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushWordSplit(sentence);
      continue;
    }
    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxLen) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, arr) => sum + arr.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.byteLength;
  }
  return out;
}

async function synthesizeViaGeminiRest(
  apiKey: string,
  text: string,
  voiceName: string,
  languageCode: string,
): Promise<{ bytes: Uint8Array; mimeType: string; engine: string }> {
  let lastError = 'Gemini TTS gagal mengembalikan audio.';

  for (const modelName of GEMINI_TTS_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text }],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceName || 'Charon',
              },
            },
            languageCode: languageCode || 'id-ID',
          },
        },
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      lastError = `HTTP ${res.status} (${modelName}): ${errBody.slice(0, 220)}`;
      if (res.status === 404 || res.status === 400) {
        continue;
      }
      throw new Error(lastError);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { data?: string; mimeType?: string };
            inline_data?: { data?: string; mime_type?: string };
          }>;
        };
      }>;
    };

    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const audioPart = parts.find(
      (p) =>
        (p.inlineData?.data && (p.inlineData.mimeType ?? '').toLowerCase().startsWith('audio/')) ||
        (p.inline_data?.data && (p.inline_data.mime_type ?? '').toLowerCase().startsWith('audio/')),
    );

    const b64 = audioPart?.inlineData?.data ?? audioPart?.inline_data?.data;
    const rawMime =
      audioPart?.inlineData?.mimeType ??
      audioPart?.inline_data?.mime_type ??
      'audio/L16;rate=24000';

    if (!b64) {
      lastError = `Respons ${modelName} tidak memuat audio.`;
      continue;
    }

    const rawBytes = base64ToUint8Array(b64);
    if (rawBytes.length === 0) {
      lastError = `Audio ${modelName} kosong.`;
      continue;
    }

    if (isWavBytes(rawBytes)) {
      return { bytes: rawBytes, mimeType: 'audio/wav', engine: `gemini-rest:${modelName}:${voiceName}` };
    }

    if (rawMime.toLowerCase().includes('l16') || rawMime.toLowerCase().includes('pcm')) {
      const rateMatch = /rate\s*=\s*(\d{4,6})/i.exec(rawMime);
      const sampleRate = rateMatch ? Number(rateMatch[1]) || 24_000 : 24_000;
      const wav = wrapPcm16AsWav(rawBytes, sampleRate);
      return { bytes: wav, mimeType: 'audio/wav', engine: `gemini-rest:${modelName}:${voiceName}` };
    }

    return { bytes: rawBytes, mimeType: rawMime, engine: `gemini-rest:${modelName}:${voiceName}` };
  }

  throw new Error(lastError);
}

async function synthesizeViaGoogleTranslateFreeTts(
  text: string,
  lang = 'id',
): Promise<{ bytes: Uint8Array; mimeType: string; engine: string }> {
  const shortLang = lang.toLowerCase().startsWith('id') ? 'id' : lang.split('-')[0] || 'id';
  const chunks = splitIndonesianTextForTts(text, GOOGLE_TTS_CHUNK_LIMIT);
  if (chunks.length === 0) {
    throw new Error('Teks narasi kosong.');
  }

  const audioChunks: Uint8Array[] = [];
  for (const chunk of chunks) {
    const encoded = encodeURIComponent(chunk);
    const endpoints = [
      `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(shortLang)}&q=${encoded}`,
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(shortLang)}&q=${encoded}`,
    ];

    let chunkBuf: Uint8Array | null = null;
    let lastStatus = 0;

    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
            Referer: 'https://translate.google.com/',
          },
        });
        lastStatus = res.status;
        if (!res.ok) continue;
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength >= 64) {
          chunkBuf = buf;
          break;
        }
      } catch {
        // try next endpoint
      }
    }

    if (!chunkBuf) {
      throw new Error(`Server suara gratis mengembalikan status HTTP ${lastStatus || 502}.`);
    }
    audioChunks.push(chunkBuf);
  }

  return {
    bytes: concatUint8Arrays(audioChunks),
    mimeType: 'audio/mpeg',
    engine: 'google-id-free',
  };
}

export async function handleTtsApiRequest(
  request: Request,
  env: TtsWorkerEnv = {},
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (request.method === 'GET') {
    return jsonResponse({
      ok: true,
      service: 'kisahlayar-tts',
      hasGeminiKey: Boolean(env.GEMINI_API_KEY?.trim()),
      fallbackReady: true,
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Metode tidak didukung. Gunakan POST.' }, 405);
  }

  let body: {
    text?: string;
    voiceName?: string;
    languageCode?: string;
    rate?: number;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Format JSON permintaan TTS tidak valid.' }, 400);
  }

  const cleanText = String(body.text ?? '').trim().slice(0, MAX_TEXT_LENGTH);
  if (!cleanText) {
    return jsonResponse({ error: 'Teks narasi tidak boleh kosong.' }, 400);
  }

  const voiceName = String(body.voiceName ?? 'Charon').trim() || 'Charon';
  const languageCode = String(body.languageCode ?? 'id-ID').trim() || 'id-ID';
  const apiKey = env.GEMINI_API_KEY?.trim();

  let geminiError = '';
  if (apiKey) {
    try {
      const result = await synthesizeViaGeminiRest(apiKey, cleanText, voiceName, languageCode);
      const copy = new Uint8Array(result.bytes.byteLength);
      copy.set(result.bytes);
      return new Response(copy.buffer, {
        status: 200,
        headers: corsHeaders({
          'Content-Type': result.mimeType,
          'X-TTS-Engine': result.engine,
          'Cache-Control': 'no-store',
        }),
      });
    } catch (err) {
      geminiError = err instanceof Error ? err.message : String(err);
    }
  }

  try {
    const freeResult = await synthesizeViaGoogleTranslateFreeTts(cleanText, languageCode);
    const copy = new Uint8Array(freeResult.bytes.byteLength);
    copy.set(freeResult.bytes);
    return new Response(copy.buffer, {
      status: 200,
      headers: corsHeaders({
        'Content-Type': freeResult.mimeType,
        'X-TTS-Engine': freeResult.engine,
        'Cache-Control': 'no-store',
      }),
    });
  } catch (err) {
    const freeError = err instanceof Error ? err.message : String(err);
    return jsonResponse(
      {
        error: 'Gagal membuat suara di server TTS.',
        detail: [geminiError, freeError].filter(Boolean).join(' | '),
      },
      502,
    );
  }
}
