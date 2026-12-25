export interface IndonesianVoicePreset {
  id: string;
  name: string;
  role: string;
  lang: string;
  genderLabel: string;
  pitch: number;
  rate: number;
  engineSlot: number;
  geminiVoice: string;
  styleHint: string;
}

export const GEMINI_TTS_VOICE_POOL = [
  'Charon',
  'Aoede',
  'Puck',
  'Zephyr',
  'Fenrir',
  'Orus',
  'Leda',
  'Kore',
] as const;

export const INDONESIAN_VOICE_PRESETS: IndonesianVoicePreset[] = [
  {
    id: 'id_narator_pria',
    name: 'Bima • Narator Cerita',
    role: 'Berat berwibawa untuk alur kisah',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 0.92,
    rate: 0.98,
    engineSlot: 0,
    geminiVoice: 'Charon',
    styleHint: 'berwibawa dan hangat seperti narator dokumenter Indonesia',
  },
  {
    id: 'id_wanita_lembut',
    name: 'Sari • Wanita Lembut',
    role: 'Halus & menyentuh untuk kisah haru',
    lang: 'id-ID',
    genderLabel: 'Wanita',
    pitch: 1.08,
    rate: 0.95,
    engineSlot: 1,
    geminiVoice: 'Aoede',
    styleHint: 'lembut, halus, dan menyentuh hati',
  },
  {
    id: 'id_promo_pria',
    name: 'Raka • Promo Antusias',
    role: 'Energik & meyakinkan untuk jualan',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 1.02,
    rate: 1.08,
    engineSlot: 2,
    geminiVoice: 'Puck',
    styleHint: 'antusias, energik, dan meyakinkan',
  },
  {
    id: 'id_promo_wanita',
    name: 'Nadia • Promo Ceria',
    role: 'Lincah & ramah untuk iklan produk',
    lang: 'id-ID',
    genderLabel: 'Wanita',
    pitch: 1.12,
    rate: 1.06,
    engineSlot: 3,
    geminiVoice: 'Zephyr',
    styleHint: 'ceria, lincah, dan ramah',
  },
  {
    id: 'id_sinematik_berat',
    name: 'Arga • Epik Sinematik',
    role: 'Dalam & megah untuk trailer/sejarah',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 0.82,
    rate: 0.9,
    engineSlot: 0,
    geminiVoice: 'Fenrir',
    styleHint: 'berat, dalam, dan sinematik',
  },
  {
    id: 'id_reels_santai',
    name: 'Dika • Shorts & Reels',
    role: 'Santai & cepat ala konten kreator',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 1.04,
    rate: 1.12,
    engineSlot: 1,
    geminiVoice: 'Orus',
    styleHint: 'santai dan akrab ala kreator konten',
  },
  {
    id: 'id_dongeng_anak',
    name: 'Laras • Dongeng Hangat',
    role: 'Ekspresif & ceria untuk cerita anak',
    lang: 'id-ID',
    genderLabel: 'Wanita',
    pitch: 1.15,
    rate: 0.96,
    engineSlot: 2,
    geminiVoice: 'Leda',
    styleHint: 'ekspresif dan hangat untuk bercerita',
  },
  {
    id: 'id_berita_tegas',
    name: 'Bagus • Berita & Edukasi',
    role: 'Artikulasi tegas & informatif',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 0.96,
    rate: 1.02,
    engineSlot: 3,
    geminiVoice: 'Charon',
    styleHint: 'tegas, rapi, dan informatif',
  },
  {
    id: 'id_misteri_dalam',
    name: 'Bayu • Misteri & Tegang',
    role: 'Pelan, gelap & membangun suasana',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 0.85,
    rate: 0.88,
    engineSlot: 0,
    geminiVoice: 'Fenrir',
    styleHint: 'pelan dan menegangkan',
  },
  {
    id: 'id_wisata_ramah',
    name: 'Putri • Pemandu Ramah',
    role: 'Seimbang & hangat untuk review',
    lang: 'id-ID',
    genderLabel: 'Wanita',
    pitch: 1.06,
    rate: 1.0,
    engineSlot: 1,
    geminiVoice: 'Kore',
    styleHint: 'ramah, natural, dan seimbang',
  },
  {
    id: 'id_puitis_damai',
    name: 'Citra • Refleksi Damai',
    role: 'Tenang & puitis untuk kutipan/nasihat',
    lang: 'id-ID',
    genderLabel: 'Wanita',
    pitch: 1.04,
    rate: 0.92,
    engineSlot: 2,
    geminiVoice: 'Aoede',
    styleHint: 'tenang, damai, dan puitis',
  },
  {
    id: 'id_motivasi_tegas',
    name: 'Tegar • Motivasi Semangat',
    role: 'Mantap & menggerakkan audiens',
    lang: 'id-ID',
    genderLabel: 'Pria',
    pitch: 0.98,
    rate: 1.05,
    engineSlot: 3,
    geminiVoice: 'Puck',
    styleHint: 'mantap dan penuh semangat',
  },
];

export function findIndonesianPresetById(presetId?: string | null): IndonesianVoicePreset {
  return (
    INDONESIAN_VOICE_PRESETS.find((p) => p.id === presetId) ?? INDONESIAN_VOICE_PRESETS[0]
  );
}

export function resolveGeminiVoiceForSlot(slot: number): string {
  const safeIdx = Math.abs(Math.round(slot)) % GEMINI_TTS_VOICE_POOL.length;
  return GEMINI_TTS_VOICE_POOL[safeIdx];
}
