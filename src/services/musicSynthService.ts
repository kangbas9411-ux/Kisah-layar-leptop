import type { BackgroundMusicMood } from '../types/studio';

const SAMPLE_RATE = 22050;
const LOOP_DURATION_SEC = 8;

const cachedMusicBlobs = new Map<string, Blob>();

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

interface ChordProgressionSpec {
  chords: number[][];
  tempoSec: number;
  pluckGain: number;
  padGain: number;
  warmthHz: number;
}

const MOOD_SPECS: Record<Exclude<BackgroundMusicMood, 'none' | 'custom'>, ChordProgressionSpec> = {
  sedih: {
    // Am - F - C - G soft reflective piano-pad progression
    chords: [
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 261.63],
      [196.0, 261.63, 329.63],
      [196.0, 246.94, 293.66],
    ],
    tempoSec: 2,
    pluckGain: 0.24,
    padGain: 0.16,
    warmthHz: 1.5,
  },
  ceria: {
    // C - G - Am - F uplifting bright progression
    chords: [
      [261.63, 329.63, 392.0],
      [196.0, 246.94, 392.0],
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 349.23],
    ],
    tempoSec: 2,
    pluckGain: 0.3,
    padGain: 0.14,
    warmthHz: 3.0,
  },
  epik: {
    // Dm - Bb - F - C broad cinematic swell
    chords: [
      [146.83, 220.0, 293.66],
      [116.54, 174.61, 233.08],
      [174.61, 261.63, 349.23],
      [130.81, 196.0, 261.63],
    ],
    tempoSec: 2,
    pluckGain: 0.2,
    padGain: 0.24,
    warmthHz: 2.0,
  },
  tegang: {
    // Em pulse + suspended harmonic tension
    chords: [
      [164.81, 196.0, 246.94],
      [155.56, 196.0, 233.08],
      [146.83, 185.0, 220.0],
      [164.81, 207.65, 246.94],
    ],
    tempoSec: 2,
    pluckGain: 0.26,
    padGain: 0.18,
    warmthHz: 4.0,
  },
  damai: {
    // Fmaj7 - Cmaj7 soft warm ambient
    chords: [
      [174.61, 220.0, 261.63, 329.63],
      [130.81, 196.0, 246.94, 329.63],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 392.0],
    ],
    tempoSec: 2,
    pluckGain: 0.18,
    padGain: 0.2,
    warmthHz: 1.0,
  },
};

export const MUSIC_MOOD_OPTIONS: Array<{
  id: BackgroundMusicMood;
  label: string;
  desc: string;
}> = [
  { id: 'none', label: 'Tanpa Musik', desc: 'Hanya suara narasi' },
  { id: 'sedih', label: 'Sedih', desc: 'Nada melankolis lembut' },
  { id: 'ceria', label: 'Ceria', desc: 'Iringan cerah & hangat' },
  { id: 'epik', label: 'Epik', desc: 'Latar sinematik megah' },
  { id: 'tegang', label: 'Tegang', desc: 'Ketukan dramatis' },
  { id: 'damai', label: 'Damai', desc: 'Ambient tenang & halus' },
];

export function getMusicMoodLabel(mood?: BackgroundMusicMood): string {
  switch (mood) {
    case 'sedih':
      return 'Sedih';
    case 'ceria':
      return 'Ceria';
    case 'epik':
      return 'Epik';
    case 'tegang':
      return 'Tegang';
    case 'damai':
      return 'Damai';
    case 'custom':
      return 'Musik Sendiri';
    default:
      return 'Tanpa Musik';
  }
}

export function getSynthesizedMusicWavBlob(mood: Exclude<BackgroundMusicMood, 'none' | 'custom'>): Blob {
  const existing = cachedMusicBlobs.get(mood);
  if (existing) return existing;

  const spec = MOOD_SPECS[mood];
  const totalSamples = SAMPLE_RATE * LOOP_DURATION_SEC;
  const samples = new Float32Array(totalSamples);
  const chordSamples = Math.floor(SAMPLE_RATE * spec.tempoSec);

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    const chordIdx = Math.min(spec.chords.length - 1, Math.floor(i / chordSamples));
    const chord = spec.chords[chordIdx];
    const localSec = (i % chordSamples) / SAMPLE_RATE;

    // Smooth crossfade envelope per bar so looping never clicks
    const fadeIn = Math.min(1, localSec / 0.12);
    const fadeOut = Math.min(1, (spec.tempoSec - localSec) / 0.14);
    const barEnv = Math.max(0, Math.min(1, fadeIn * fadeOut));

    let pad = 0;
    for (let c = 0; c < chord.length; c += 1) {
      const freq = chord[c];
      pad += Math.sin(2 * Math.PI * freq * t) * 0.55;
      pad += Math.sin(2 * Math.PI * (freq * 0.5) * t) * 0.25;
    }
    pad = (pad / chord.length) * barEnv * spec.padGain;

    // Gentle arpeggio pluck notes every 0.5 sec
    const stepSec = 0.5;
    const stepIdx = Math.floor(localSec / stepSec);
    const stepOffset = localSec - stepIdx * stepSec;
    const noteFreq = chord[stepIdx % chord.length] * 2;
    const pluckAttack = Math.min(1, stepOffset / 0.015);
    const pluckDecay = Math.exp(-stepOffset * (2.6 + spec.warmthHz * 0.3));
    const pluck =
      (Math.sin(2 * Math.PI * noteFreq * t) +
        0.22 * Math.sin(4 * Math.PI * noteFreq * t)) *
      pluckAttack *
      pluckDecay *
      spec.pluckGain;

    // Loop boundary crossfade
    const loopEnv =
      t < 0.04 ? t / 0.04 : t > LOOP_DURATION_SEC - 0.04 ? (LOOP_DURATION_SEC - t) / 0.04 : 1;

    samples[i] = (pad + pluck) * loopEnv * 0.72;
  }

  const wavBlob = encodeMonoWav(samples, SAMPLE_RATE);
  cachedMusicBlobs.set(mood, wavBlob);
  return wavBlob;
}
