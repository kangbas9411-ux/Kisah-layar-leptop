import { getAI, getGenerativeModel, GoogleAIBackend, ResponseModality } from 'firebase/ai';
import { getFirebaseApp } from './firebaseClient';

export interface WebTtsSynthesisParams {
  text: string;
  geminiVoice?: string | null;
  rate?: number;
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

let webGeminiBlockedUntilMs = 0;
let lastBlockReason = '';

export function isWebGeminiTtsTemporarilyBlocked(): boolean {
  return Date.now() < webGeminiBlockedUntilMs;
}

export function getWebGeminiTtsBlockReason(): string {
  return lastBlockReason;
}

export function clearWebGeminiTtsBlock(): void {
  webGeminiBlockedUntilMs = 0;
  lastBlockReason = '';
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
      message: 'Kuota suara AI sedang penuh sementara. Tunggu sebentar lalu coba lagi, atau gunakan Rekam / Kirim Suara.',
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
      message: 'Layanan suara AI diblokir untuk domain browser ini. Periksa izin domain / App Check di Firebase Console, atau gunakan Kirim / Rekam Suara.',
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

/**
 * Generates real playable Indonesian WAV narration audio in Web Desktop / Cloudflare Pages
 * using Firebase AI Logic (Gemini TTS), identical to the Android APK voice engine.
 */
export async function synthesizeWebSpeechAudioWav(
  params: WebTtsSynthesisParams,
): Promise<WebTtsSynthesisResult> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Isi teks narasi terlebih dahulu agar suara dapat dibuat.');
  }

  if (isWebGeminiTtsTemporarilyBlocked()) {
    throw new Error(
      lastBlockReason || 'Layanan suara otomatis sedang tidak tersedia sementara. Coba lagi sebentar.',
    );
  }

  const voiceName = (params.geminiVoice ?? 'Charon').trim() || 'Charon';
  const rate = Number.isFinite(params.rate) ? Number(params.rate) : 1;
  const languageCode = params.languageCode || 'id-ID';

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

    const response = await withTimeout(
      model.generateContent(cleanText),
      TTS_REQUEST_TIMEOUT_MS,
    );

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

    const rawMime = audioPart.inlineData.mimeType || 'audio/L16;rate=24000';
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
    const blob = new Blob([copyBuffer.buffer], { type: finalMime });

    return {
      blob,
      mimeType: finalMime,
      durationSec,
      engine: `gemini-tts:${voiceName}`,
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
