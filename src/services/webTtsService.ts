import { getAI, getGenerativeModel, GoogleAIBackend, ResponseModality } from 'firebase/ai';
import { getFirebaseApp } from './firebaseClient';

export interface WebTtsSynthesisParams {
  text: string;
  geminiVoice?: string | null;
  rate?: number;
  pitch?: number;
  languageCode?: string;
}

export interface WebTtsSynthesisResult {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  engine: string;
}

const SAMPLE_RATE_REGEX = /rate\s*=\s*(\d{4,6})/i;
const TTS_REQUEST_TIMEOUT_MS = 35_000;
const USER_GEMINI_KEY_STORAGE = 'kisahlayar_user_gemini_api_key';
const GEMINI_REST_MODELS = [
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts',
];

let webGeminiBlockedUntilMs = 0;
let userKeyBlockedUntilMs = 0;
let lastBlockReason = '';
let serverTtsUnavailableUntilMs = 0;
let lastTtsEngineUsed = '';

export function isWebGeminiTtsTemporarilyBlocked(): boolean {
  return Date.now() < webGeminiBlockedUntilMs;
}

export function getWebGeminiTtsBlockReason(): string {
  return lastBlockReason;
}

export function clearWebGeminiTtsBlock(): void {
  webGeminiBlockedUntilMs = 0;
  userKeyBlockedUntilMs = 0;
  lastBlockReason = '';
  serverTtsUnavailableUntilMs = 0;
}

export function getLastWebTtsEngineUsed(): string {
  return lastTtsEngineUsed;
}

export function formatWebTtsEngineLabel(engine: string): string {
  if (!engine) return '';
  if (engine.startsWith('google-id-free')) return 'Cloudflare TTS Gratis';
  if (engine.startsWith('gemini-rest:')) return 'Cloudflare Gemini AI';
  if (engine.startsWith('gemini-key:')) return 'Gemini AI (Kunci Pribadi)';
  if (engine.startsWith('firebase-ai:')) return 'Gemini AI (Firebase)';
  return engine;
}

export function getStoredUserGeminiApiKey(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return (window.localStorage.getItem(USER_GEMINI_KEY_STORAGE) ?? '').trim();
  } catch {
    return '';
  }
}

export function setStoredUserGeminiApiKey(rawKey: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const cleaned = rawKey.trim();
    if (cleaned) {
      window.localStorage.setItem(USER_GEMINI_KEY_STORAGE, cleaned);
    } else {
      window.localStorage.removeItem(USER_GEMINI_KEY_STORAGE);
    }
    clearWebGeminiTtsBlock();
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clearStoredUserGeminiApiKey(): void {
  setStoredUserGeminiApiKey('');
}

export function isAllWebTtsBlocked(): boolean {
  const hasUsableUserKey =
    Boolean(getStoredUserGeminiApiKey()) && Date.now() >= userKeyBlockedUntilMs;
  if (hasUsableUserKey) return false;
  return isWebGeminiTtsTemporarilyBlocked() && Date.now() < serverTtsUnavailableUntilMs;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isWavBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

/**
 * Linearly resamples 16-bit signed little-endian mono PCM to adjust speech speed cleanly.
 */
export function resamplePcm16Mono(pcmBytes: Uint8Array, speedFactor: number): Uint8Array {
  const safeSpeed = Math.max(0.65, Math.min(1.55, speedFactor));
  const sampleCount = Math.floor(pcmBytes.length / 2);
  if (sampleCount < 4 || Math.abs(safeSpeed - 1) < 0.04) {
    return pcmBytes;
  }

  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2);
  const outCount = Math.max(2, Math.round(sampleCount / safeSpeed));
  const outBytes = new Uint8Array(outCount * 2);
  const outView = new DataView(outBytes.buffer);

  for (let i = 0; i < outCount; i += 1) {
    const srcPos = Math.max(0, Math.min(sampleCount - 1, i * safeSpeed));
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(sampleCount - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const s0 = view.getInt16(idx0 * 2, true);
    const s1 = view.getInt16(idx1 * 2, true);
    const interp = Math.round(s0 * (1 - frac) + s1 * frac);
    const clamped = Math.max(-32768, Math.min(32767, interp));
    outView.setInt16(i * 2, clamped, true);
  }

  return outBytes;
}

/**
 * Wraps raw signed 16-bit mono PCM bytes inside a standard RIFF/WAVE container.
 */
export function wrapPcm16AsWavBytes(
  pcmBytes: Uint8Array,
  sampleRate = 24_000,
  channels = 1,
  bitsPerSample = 16,
): Uint8Array {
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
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

function estimateWavDurationSec(wavBytes: Uint8Array): number {
  if (wavBytes.length < 44) return 2;
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.length);
  const byteRate = view.getUint32(28, true);
  if (byteRate <= 0) return 2;
  const dataSize = Math.max(0, wavBytes.length - 44);
  return Math.max(0.8, Number((dataSize / byteRate).toFixed(2)));
}

function applySpeedToWavBytes(wavBytes: Uint8Array, speedFactor: number): Uint8Array {
  if (Math.abs(speedFactor - 1) < 0.04 || wavBytes.length < 44) return wavBytes;
  try {
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.length);
    const channels = Math.max(1, view.getUint16(22, true));
    const sampleRate = Math.max(8000, view.getUint32(24, true));
    const bitsPerSample = view.getUint16(34, true);
    if (channels !== 1 || bitsPerSample !== 16) return wavBytes;

    let offset = 12;
    while (offset + 8 <= wavBytes.length) {
      const id = String.fromCharCode(
        wavBytes[offset],
        wavBytes[offset + 1],
        wavBytes[offset + 2],
        wavBytes[offset + 3],
      );
      const size = view.getUint32(offset + 4, true);
      if (id === 'data' && offset + 8 + size <= wavBytes.length) {
        const pcm = wavBytes.slice(offset + 8, offset + 8 + size);
        const resampled = resamplePcm16Mono(pcm, speedFactor);
        return wrapPcm16AsWavBytes(resampled, sampleRate, 1, 16);
      }
      offset += 8 + size + (size & 1);
    }
  } catch {
    // ignore malformed wav chunks
  }
  return wavBytes;
}

function encodeAudioBufferToWavBlob(buffer: AudioBuffer): { blob: Blob; durationSec: number } {
  const numSamples = buffer.length;
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const pcmBytes = new Uint8Array(numSamples * 2);
  const view = new DataView(pcmBytes.buffer);

  for (let i = 0; i < numSamples; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      sum += buffer.getChannelData(ch)[i] ?? 0;
    }
    const sample = Math.max(-1, Math.min(1, sum / Math.max(1, channels)));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }

  const wavBytes = wrapPcm16AsWavBytes(pcmBytes, sampleRate, 1, 16);
  const copy = new Uint8Array(wavBytes.byteLength);
  copy.set(wavBytes);
  return {
    blob: new Blob([copy.buffer], { type: 'audio/wav' }),
    durationSec: Math.max(0.8, Number(buffer.duration.toFixed(2))),
  };
}

/**
 * Decodes returned MP3/audio bytes via Web Audio API, applies pitch & speed
 * character matching the chosen Indonesian narrator preset, and saves as WAV.
 */
async function transcodeToStyledWav(
  rawBytes: Uint8Array,
  rawMime: string,
  rate: number,
  pitch: number,
  fallbackText: string,
): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {
  const safeRate = Math.max(0.75, Math.min(1.45, Number.isFinite(rate) ? rate : 1));
  const safePitch = Math.max(0.75, Math.min(1.35, Number.isFinite(pitch) ? pitch : 1));
  const combinedFactor = Math.max(0.72, Math.min(1.45, safePitch * (0.65 + safeRate * 0.35)));

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx && typeof OfflineAudioContext !== 'undefined') {
      const ctx = new AudioCtx();
      try {
        const copy = new Uint8Array(rawBytes.byteLength);
        copy.set(rawBytes);
        const decoded = await ctx.decodeAudioData(copy.buffer.slice(0));
        const targetRate = 24_000;
        const outDuration = Math.max(0.5, decoded.duration / combinedFactor);
        const outFrames = Math.max(1, Math.ceil(outDuration * targetRate));
        const offline = new OfflineAudioContext(1, outFrames, targetRate);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.playbackRate.value = combinedFactor;
        source.connect(offline.destination);
        source.start(0);
        const rendered = await offline.startRendering();
        const encoded = encodeAudioBufferToWavBlob(rendered);
        return {
          blob: encoded.blob,
          mimeType: 'audio/wav',
          durationSec: encoded.durationSec,
        };
      } finally {
        await ctx.close().catch(() => undefined);
      }
    }
  } catch {
    // Graceful fallback: keep raw MP3/audio blob playable directly
  }

  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);
  return {
    blob: new Blob([copy.buffer], { type: rawMime || 'audio/mpeg' }),
    mimeType: rawMime || 'audio/mpeg',
    durationSec: Math.max(1.8, Number((fallbackText.split(/\s+/).length / 2.6).toFixed(2))),
  };
}

function finalizeGeminiAudioBytes(
  rawBytes: Uint8Array,
  rawMime: string,
  rate: number,
  cleanText: string,
): { blob: Blob; mimeType: string; durationSec: number } {
  let finalBytes: Uint8Array;
  let finalMime = 'audio/wav';
  let durationSec = 2;

  if (isWavBytes(rawBytes)) {
    finalBytes = applySpeedToWavBytes(rawBytes, rate);
    durationSec = estimateWavDurationSec(finalBytes);
  } else if (rawMime.toLowerCase().includes('l16') || rawMime.toLowerCase().includes('pcm')) {
    const rateMatch = SAMPLE_RATE_REGEX.exec(rawMime);
    const sampleRate = rateMatch ? Number(rateMatch[1]) || 24_000 : 24_000;
    const adjusted = resamplePcm16Mono(rawBytes, rate);
    finalBytes = wrapPcm16AsWavBytes(adjusted, sampleRate, 1, 16);
    durationSec = estimateWavDurationSec(finalBytes);
  } else {
    finalBytes = rawBytes;
    finalMime = rawMime;
    durationSec = Math.max(1.8, Number((cleanText.split(/\s+/).length / 2.6).toFixed(2)));
  }

  const copyBuffer = new Uint8Array(finalBytes.length);
  copyBuffer.set(finalBytes);
  return {
    blob: new Blob([copyBuffer.buffer], { type: finalMime }),
    mimeType: finalMime,
    durationSec,
  };
}

function formatFriendlyTtsError(err: unknown): { message: string; blockMs: number } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit')
  ) {
    return {
      message: 'Kuota suara AI sedang penuh sementara. Tunggu sebentar lalu coba lagi.',
      blockMs: 60_000,
    };
  }
  if (
    lower.includes('app check') ||
    lower.includes('403') ||
    lower.includes('permission') ||
    lower.includes('api key') ||
    lower.includes('unauthorized') ||
    lower.includes('referer')
  ) {
    return {
      message:
        'Firebase AI Logic dibatasi untuk domain browser ini. Masukkan Kunci Gemini AI gratis di tab Suara agar semua 12 suara AI aktif langsung di laptop.',
      blockMs: 5 * 60_000,
    };
  }
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('offline')) {
    return {
      message: 'Koneksi internet terputus sehingga suara otomatis gagal dibuat. Coba lagi saat online.',
      blockMs: 15_000,
    };
  }
  if (lower.includes('timeout')) {
    return {
      message: 'Waktu tunggu server suara AI habis. Coba lagi beberapa saat.',
      blockMs: 0,
    };
  }
  return {
    message: raw || 'Gagal membuat suara otomatis di browser.',
    blockMs: 0,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('timeout: Permintaan suara melebihi batas waktu.'));
    }, timeoutMs);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function synthesizeViaDirectGeminiApiKey(
  apiKey: string,
  cleanText: string,
  voiceName: string,
  rate: number,
  languageCode: string,
): Promise<WebTtsSynthesisResult> {
  let lastError = 'Kunci Gemini AI gagal menghasilkan suara.';

  for (const modelName of GEMINI_REST_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await withTimeout(
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: cleanText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
              languageCode,
            },
          },
        }),
      }),
      TTS_REQUEST_TIMEOUT_MS,
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      let parsedMsg = errBody.slice(0, 200);
      try {
        const parsed = JSON.parse(errBody) as { error?: { message?: string } };
        if (parsed.error?.message) parsedMsg = parsed.error.message;
      } catch {
        // keep slice
      }
      if (res.status === 404 || res.status === 400) {
        lastError = parsedMsg || `Model ${modelName} tidak tersedia (${res.status}).`;
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Kunci Gemini AI ditolak (${res.status}): ${parsedMsg}`);
      }
      if (res.status === 429) {
        throw new Error('Kuota Kunci Gemini AI sedang penuh (429). Tunggu beberapa detik lalu coba lagi.');
      }
      throw new Error(parsedMsg || `Gagal menghubungi Gemini TTS (HTTP ${res.status}).`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { data?: string; mimeType?: string };
            inline_data?: { data?: string; mime_type?: string };
          }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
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
      lastError = 'Server Gemini tidak mengembalikan data audio.';
      continue;
    }

    const rawBytes = decodeBase64ToBytes(b64);
    const out = finalizeGeminiAudioBytes(rawBytes, rawMime, rate, cleanText);
    return {
      ...out,
      engine: `gemini-key:${modelName}:${voiceName}`,
    };
  }

  throw new Error(lastError);
}

async function synthesizeViaFirebaseAiLogic(
  cleanText: string,
  voiceName: string,
  rate: number,
  languageCode: string,
): Promise<WebTtsSynthesisResult> {
  if (isWebGeminiTtsTemporarilyBlocked()) {
    throw new Error(
      lastBlockReason || 'Firebase AI Logic dibatasi sementara untuk domain browser ini.',
    );
  }

  try {
    const ai = getAI(getFirebaseApp(), { backend: new GoogleAIBackend() });
    const model = getGenerativeModel(ai, {
      model: 'gemini-3.1-flash-tts-preview',
      generationConfig: {
        responseModalities: [ResponseModality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
          languageCode,
        },
      },
    });

    const response = await withTimeout(model.generateContent(cleanText), TTS_REQUEST_TIMEOUT_MS);
    const parts = response.response?.candidates?.[0]?.content?.parts ?? [];
    const audioPart = parts.find(
      (part) =>
        'inlineData' in part &&
        part.inlineData &&
        typeof part.inlineData.data === 'string' &&
        part.inlineData.mimeType?.toLowerCase().startsWith('audio/'),
    ) as { inlineData: { data: string; mimeType: string } } | undefined;

    if (!audioPart?.inlineData?.data) {
      throw new Error('Server suara AI tidak mengembalikan data audio.');
    }

    const rawBytes = decodeBase64ToBytes(audioPart.inlineData.data);
    if (rawBytes.length === 0) {
      throw new Error('Audio suara dari server AI kosong.');
    }

    const out = finalizeGeminiAudioBytes(
      rawBytes,
      audioPart.inlineData.mimeType || 'audio/L16;rate=24000',
      rate,
      cleanText,
    );
    return {
      ...out,
      engine: `firebase-ai:${voiceName}`,
    };
  } catch (err) {
    const info = formatFriendlyTtsError(err);
    if (info.blockMs > 0) {
      webGeminiBlockedUntilMs = Date.now() + info.blockMs;
      lastBlockReason = info.message;
    }
    throw new Error(info.message);
  }
}

async function synthesizeViaServerEndpoint(
  cleanText: string,
  voiceName: string,
  rate: number,
  pitch: number,
  languageCode: string,
): Promise<WebTtsSynthesisResult> {
  if (Date.now() < serverTtsUnavailableUntilMs) {
    throw new Error('Endpoint /api/tts belum aktif di server hosting ini.');
  }

  const res = await withTimeout(
    fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText, voiceName, rate, languageCode }),
    }),
    TTS_REQUEST_TIMEOUT_MS,
  );

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!res.ok || !contentType.startsWith('audio/')) {
    // If hosting returns 404 or SPA index.html, skip cleanly for 5 minutes
    if (res.status === 404 || res.status === 405 || contentType.includes('text/html')) {
      serverTtsUnavailableUntilMs = Date.now() + 5 * 60_000;
    }
    throw new Error(`Server /api/tts belum tersedia (${res.status}).`);
  }

  const rawBytes = new Uint8Array(await res.arrayBuffer());
  if (rawBytes.byteLength < 64) {
    throw new Error('Audio dari server /api/tts kosong.');
  }

  const serverEngine = res.headers.get('x-tts-engine') || 'server-api';
  if (contentType.includes('wav') && isWavBytes(rawBytes)) {
    const out = finalizeGeminiAudioBytes(rawBytes, 'audio/wav', rate, cleanText);
    return { ...out, engine: serverEngine };
  }

  const styled = await transcodeToStyledWav(rawBytes, contentType, rate, pitch, cleanText);
  return { ...styled, engine: serverEngine };
}

/**
 * Generates real playable Indonesian WAV narration audio in Web Desktop / Cloudflare:
 * 1) User's optional local Gemini API Key (direct REST, bypasses App Check on ANY domain)
 * 2) Firebase AI Logic (works automatically on allowed domains / preview)
 * 3) Same-origin /api/tts server endpoint (Cloudflare Pages Functions / Workers)
 */
export async function synthesizeWebSpeechAudioWav(
  params: WebTtsSynthesisParams,
): Promise<WebTtsSynthesisResult> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Isi teks narasi terlebih dahulu agar suara dapat dibuat.');
  }

  const voiceName = (params.geminiVoice ?? 'Charon').trim() || 'Charon';
  const rate = Number.isFinite(params.rate) ? Number(params.rate) : 1;
  const pitch = Number.isFinite(params.pitch) ? Number(params.pitch) : 1;
  const languageCode = params.languageCode || 'id-ID';

  const errors: string[] = [];

  // Tier 1: Direct Gemini REST API with user's optional API key (falls through on 429/error!)
  const userApiKey = getStoredUserGeminiApiKey();
  if (userApiKey && Date.now() >= userKeyBlockedUntilMs) {
    try {
      const res = await synthesizeViaDirectGeminiApiKey(
        userApiKey,
        cleanText,
        voiceName,
        rate,
        languageCode,
      );
      lastTtsEngineUsed = res.engine;
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('401') || msg.includes('403') || msg.toLowerCase().includes('kuota')) {
        userKeyBlockedUntilMs = Date.now() + 2 * 60_000;
      }
      errors.push(msg);
    }
  }

  // Tier 2: Same-origin Cloudflare Workers / Pages /api/tts endpoint (free, zero API key needed)
  try {
    const res = await synthesizeViaServerEndpoint(cleanText, voiceName, rate, pitch, languageCode);
    lastTtsEngineUsed = res.engine;
    return res;
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  // Tier 3: Firebase AI Logic fallback (works when domain / App Check allows)
  try {
    const res = await synthesizeViaFirebaseAiLogic(cleanText, voiceName, rate, languageCode);
    lastTtsEngineUsed = res.engine;
    return res;
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  const primaryMsg =
    errors[0] ||
    'Server suara otomatis belum dapat dijangkau. Coba ulangi beberapa saat atau masukkan Kunci Gemini AI gratis di tab Suara.';
  throw new Error(primaryMsg);
}
