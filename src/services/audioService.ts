import { formatBytes } from '../utils/format';

const MAX_AUDIO_SIZE_BYTES = 60 * 1024 * 1024; // 60 MB

export function validateAudioFile(file: File): string | null {
  if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|aac|webm|opus)$/i.test(file.name)) {
    return `File "${file.name}" bukan format audio yang dikenali.`;
  }
  if (file.size === 0) {
    return `File audio "${file.name}" kosong (0 B).`;
  }
  if (file.size > MAX_AUDIO_SIZE_BYTES) {
    return `Ukuran audio "${file.name}" (${formatBytes(file.size)}) melebihi batas aman 60 MB.`;
  }
  return null;
}

export async function probeAudioDuration(blob: Blob): Promise<number | null> {
  // First try AudioContext decode for accurate duration
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      try {
        const buffer = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buffer.slice(0));
        if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
          return Number(decoded.duration.toFixed(2));
        }
      } finally {
        await ctx.close().catch(() => undefined);
      }
    }
  } catch {
    // Fallback to HTMLAudioElement metadata probing
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    const cleanup = () => {
      URL.revokeObjectURL(url);
      audio.src = '';
    };
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? Number(audio.duration.toFixed(2)) : null;
      cleanup();
      resolve(dur);
    };
    audio.onerror = () => {
      cleanup();
      resolve(null);
    };
    audio.src = url;
  });
}

export function detectAudioFormatBadge(file: { name: string; type?: string }): 'WAV' | 'MP3' | 'AUDIO' {
  const lower = `${file.name} ${file.type ?? ''}`.toLowerCase();
  if (lower.includes('wav')) return 'WAV';
  if (lower.includes('mp3') || lower.includes('mpeg')) return 'MP3';
  return 'AUDIO';
}

export async function estimateVocalPitchFactor(blob: Blob): Promise<number> {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return 1.0;

    const ctx = new AudioCtx();
    try {
      const buffer = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buffer.slice(0));
      const data = decoded.getChannelData(0);
      if (data.length < 512) return 1.0;

      // Measure zero-crossing rate on active voiced segments (up to first 4 seconds)
      const maxSamples = Math.min(data.length, decoded.sampleRate * 4);
      let crossings = 0;
      let activeCount = 0;
      for (let i = 1; i < maxSamples; i += 1) {
        if (Math.abs(data[i]) > 0.025) {
          activeCount += 1;
          if ((data[i - 1] < 0 && data[i] >= 0) || (data[i - 1] >= 0 && data[i] < 0)) {
            crossings += 1;
          }
        }
      }
      if (activeCount < 200) return 1.0;
      const zcrHz = (crossings / 2) / (activeCount / decoded.sampleRate);
      // Map typical fundamental/harmonic vocal brightness (90Hz..340Hz) -> 0.80..1.24 TTS pitch factor
      const normalized = Math.max(0.78, Math.min(1.24, 0.78 + ((zcrHz - 90) / 260) * 0.44));
      return Number(normalized.toFixed(2));
    } finally {
      await ctx.close().catch(() => undefined);
    }
  } catch {
    return 1.0;
  }
}

export interface MicRecorderSession {
  stop: () => Promise<Blob>;
  cancel: () => void;
  getAudioLevel: () => number; // 0 - 1
  mimeType: string;
}

export function getSupportedAudioRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

/**
 * Starts microphone recording ONLY when explicitly called by the user.
 * Uses Web Audio AnalyserNode for real live volume metering.
 */
export async function startMicrophoneRecording(): Promise<MicRecorderSession> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Browser atau perangkat ini tidak mendukung perekaman mikrofon (getUserMedia).');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder API tidak tersedia pada browser ini.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const mimeType = getSupportedAudioRecorderMimeType();
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let dataArray: Uint8Array<ArrayBuffer> | null = null;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      dataArray = new Uint8Array(analyser.frequencyBinCount);
    }
  } catch {
    // Meter optional if AudioContext fails
  }

  const cleanupResources = () => {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    if (audioCtx) {
      audioCtx.close().catch(() => undefined);
      audioCtx = null;
    }
  };

  recorder.start(250);

  return {
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    getAudioLevel: () => {
      if (!analyser || !dataArray) return 0;
      analyser.getByteTimeDomainData(dataArray);
      let sumSquares = 0;
      for (let i = 0; i < dataArray.length; i += 1) {
        const normalized = (dataArray[i] - 128) / 128;
        sumSquares += normalized * normalized;
      }
      const rms = Math.sqrt(sumSquares / dataArray.length);
      return Math.min(1, rms * 3.2);
    },
    stop: () =>
      new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          const finalMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunks, { type: finalMime });
          cleanupResources();
          if (blob.size === 0) {
            reject(new Error('Hasil rekaman suara kosong. Pastikan mikrofon aktif.'));
            return;
          }
          resolve(blob);
        };
        recorder.onerror = () => {
          cleanupResources();
          reject(new Error('Terjadi kesalahan saat merekam suara.'));
        };
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          cleanupResources();
        }
      }),
    cancel: () => {
      try {
        if (recorder.state !== 'inactive') {
          recorder.onstop = null;
          recorder.stop();
        }
      } finally {
        cleanupResources();
      }
    },
  };
}
