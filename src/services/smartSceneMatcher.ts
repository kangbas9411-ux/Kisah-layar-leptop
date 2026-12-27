import { getAI, getGenerativeModel, GoogleAIBackend } from 'firebase/ai';
import type { SceneItem, StudioProject } from '../types/studio';
import { resizeImageBlobToJpegBase64 } from './aiStudioBridge';
import { getFirebaseApp } from './firebaseClient';
import { getMediaBlobFromDb } from './projectDb';
import { getStoredUserGeminiApiKey } from './webTtsService';
import { applySmartDurationsToScenes } from '../utils/sceneDuration';

export interface SmartMatchCandidateImage {
  blobId: string;
  name: string;
  base64: string;
}

export interface SmartMatchAssignment {
  sceneIndex: number;
  imageIndex: number;
  reason?: string;
}

export interface SmartMatchResult {
  scenes: SceneItem[];
  matchedCount: number;
  durationAdjustedCount: number;
  totalDurationSec: number;
  visionUsed: boolean;
  engineLabel: string;
  warning?: string;
}

const GEMINI_VISION_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];

function buildVisionPrompt(narrations: string[], imageCount: number): string {
  const lines = narrations.map((t, i) => `A${i + 1}: ${t || '(tanpa teks)'}`).join('\n');
  return [
    `Anda adalah editor video profesional Bahasa Indonesia.`,
    `Tersedia ${imageCount} gambar berlabel G1 sampai G${imageCount} dan ${narrations.length} narasi adegan berlabel A1 sampai A${narrations.length}.`,
    `Tugas Anda: lihat isi visual setiap gambar secara cermat (tokoh, lokasi, benda, suasana, aksi) lalu pasangkan SETIAP narasi adegan (A1..A${narrations.length}) dengan gambar yang PALING SESUAI.`,
    `Aturan penting:`,
    `- Gunakan setiap gambar secara unik (tidak mengulang gambar yang sama) jika jumlah gambar >= jumlah adegan.`,
    `- Hanya boleh memilih indeks gambar 1 sampai ${imageCount}.`,
    `- Balas HANYA JSON valid dengan format persis seperti ini:`,
    `{"assignments":[{"sceneNumber":1,"imageNumber":3,"reason":"alasan singkat"}]}`,
    ``,
    `Daftar narasi adegan:`,
    lines,
  ].join('\n');
}

export function parseVisionAssignmentsJson(
  rawText: string,
  sceneCount: number,
  imageCount: number,
): SmartMatchAssignment[] {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  const slice = jsonStart >= 0 && jsonEnd > jsonStart ? cleaned.slice(jsonStart, jsonEnd + 1) : cleaned;

  const parsed = JSON.parse(slice) as {
    assignments?: Array<{
      sceneNumber?: number;
      sceneIndex?: number;
      imageNumber?: number;
      imageIndex?: number;
      reason?: string;
    }>;
  };

  if (!Array.isArray(parsed.assignments) || parsed.assignments.length === 0) {
    throw new Error('Format hasil pencocokan AI tidak valid.');
  }

  const byScene = new Map<number, SmartMatchAssignment>();
  for (const item of parsed.assignments) {
    const scIdx =
      typeof item.sceneNumber === 'number'
        ? Math.round(item.sceneNumber) - 1
        : typeof item.sceneIndex === 'number'
          ? Math.round(item.sceneIndex)
          : -1;
    const imgIdx =
      typeof item.imageNumber === 'number'
        ? Math.round(item.imageNumber) - 1
        : typeof item.imageIndex === 'number'
          ? Math.round(item.imageIndex)
          : -1;
    if (scIdx >= 0 && scIdx < sceneCount && imgIdx >= 0 && imgIdx < imageCount) {
      byScene.set(scIdx, {
        sceneIndex: scIdx,
        imageIndex: imgIdx,
        reason: typeof item.reason === 'string' ? item.reason.slice(0, 120) : undefined,
      });
    }
  }

  // Enforce unique 1-to-1 assignments when enough images exist using two-pass reservation
  if (imageCount >= sceneCount) {
    const usedImages = new Set<number>();
    const finalized = new Array<SmartMatchAssignment | null>(sceneCount).fill(null);

    // Pass 1: honor every scene's first-choice unique match
    for (let s = 0; s < sceneCount; s += 1) {
      const picked = byScene.get(s);
      if (picked && !usedImages.has(picked.imageIndex)) {
        usedImages.add(picked.imageIndex);
        finalized[s] = picked;
      }
    }

    // Pass 2: assign remaining unused images to any duplicate or missing scene
    for (let s = 0; s < sceneCount; s += 1) {
      if (finalized[s]) continue;
      const picked = byScene.get(s);
      let fallbackIdx = s % imageCount;
      for (let cand = 0; cand < imageCount; cand += 1) {
        if (!usedImages.has(cand)) {
          fallbackIdx = cand;
          break;
        }
      }
      usedImages.add(fallbackIdx);
      finalized[s] = {
        sceneIndex: s,
        imageIndex: fallbackIdx,
        reason: picked?.reason,
      };
    }
    return finalized as SmartMatchAssignment[];
  }

  return Array.from(byScene.values()).sort((a, b) => a.sceneIndex - b.sceneIndex);
}

async function callVisionViaUserApiKey(
  apiKey: string,
  images: SmartMatchCandidateImage[],
  prompt: string,
): Promise<{ text: string; engine: string }> {
  const parts: Array<Record<string, unknown>> = [];
  images.forEach((img, idx) => {
    parts.push({ text: `GAMBAR G${idx + 1}:` });
    parts.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: img.base64,
      },
    });
  });
  parts.push({ text: prompt });

  let lastErr = 'Gagal menganalisis gambar dengan Gemini Vision.';
  for (const modelName of GEMINI_VISION_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      lastErr = `Gemini Vision (${res.status}): ${txt.slice(0, 180)}`;
      if (res.status === 404 || res.status === 400) continue;
      throw new Error(lastErr);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    if (text) return { text, engine: `Gemini Vision (${modelName})` };
  }
  throw new Error(lastErr);
}

async function callVisionViaServerEndpoint(
  images: SmartMatchCandidateImage[],
  prompt: string,
): Promise<{ text: string; engine: string }> {
  const res = await fetch('/api/ai-match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      images: images.map((img, idx) => ({
        label: `G${idx + 1}`,
        base64: img.base64,
        mimeType: 'image/jpeg',
      })),
    }),
  });
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!res.ok || !contentType.includes('application/json')) {
    throw new Error(`Endpoint /api/ai-match belum aktif (${res.status}).`);
  }
  const data = (await res.json()) as { text?: string; model?: string; error?: string };
  if (!data.text) {
    throw new Error(data.error || 'Respons /api/ai-match kosong.');
  }
  return { text: data.text, engine: `Cloudflare AI (${data.model || 'gemini'})` };
}

async function callVisionViaFirebaseAiLogic(
  images: SmartMatchCandidateImage[],
  prompt: string,
): Promise<{ text: string; engine: string }> {
  const ai = getAI(getFirebaseApp(), { backend: new GoogleAIBackend() });
  const model = getGenerativeModel(ai, {
    model: 'gemini-2.5-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.2,
    },
  });

  const parts: Array<string | { type: 'inlineData'; inlineData: { data: string; mimeType: string } }> = [];
  images.forEach((img, idx) => {
    parts.push(`GAMBAR G${idx + 1}:`);
    parts.push({ type: 'inlineData', inlineData: { data: img.base64, mimeType: 'image/jpeg' } });
  });
  parts.push(prompt);

  const response = await model.generateContent(parts);
  const text = response.response.text();
  if (!text) throw new Error('Firebase AI Vision tidak mengembalikan teks.');
  return { text, engine: 'Gemini Vision (Firebase)' };
}

/**
 * Collects unique visual candidates from scenes and cut panels, analyzes them
 * with Gemini Vision to match every narration line to the most relevant photo,
 * and fits every scene duration strictly to its narration/audio length.
 */
export async function smartMatchImagesAndDurations(
  project: StudioProject,
  onStatus?: (label: string) => void,
): Promise<SmartMatchResult> {
  const scenes = project.scenes;
  if (scenes.length === 0) {
    return {
      scenes,
      matchedCount: 0,
      durationAdjustedCount: 0,
      totalDurationSec: 0,
      visionUsed: false,
      engineLabel: 'Durasi Lokal',
    };
  }

  onStatus?.('Menyesuaikan durasi semua adegan ke narasi...');
  const durationFit = applySmartDurationsToScenes(scenes, project.voicePreference.rate);

  // Gather unique image blobIds across scenes + cutPanels (preserve original ordering)
  const seenIds = new Set<string>();
  const rawImageRefs: Array<{ blobId: string; name: string }> = [];
  for (let i = 0; i < scenes.length; i += 1) {
    const id = scenes[i].imageBlobId;
    if (id && !seenIds.has(id)) {
      seenIds.add(id);
      rawImageRefs.push({ blobId: id, name: scenes[i].imageName || `Gambar_${i + 1}.jpg` });
    }
  }
  for (let i = 0; i < (project.cutPanels ?? []).length; i += 1) {
    const panel = project.cutPanels[i];
    if (panel?.blobId && !seenIds.has(panel.blobId)) {
      seenIds.add(panel.blobId);
      rawImageRefs.push({ blobId: panel.blobId, name: `Panel_${i + 1}.jpg` });
    }
  }

  if (rawImageRefs.length < 2) {
    return {
      scenes: durationFit.scenes,
      matchedCount: 0,
      durationAdjustedCount: durationFit.adjustedCount,
      totalDurationSec: durationFit.totalDurationSec,
      visionUsed: false,
      engineLabel: 'Durasi Lokal',
      warning: 'Tambahkan minimal 2 gambar agar AI dapat mencocokkan urutan gambar dengan narasi.',
    };
  }

  const maxSize = rawImageRefs.length > 16 ? 256 : 320;
  onStatus?.(`Membaca ${rawImageRefs.length} gambar untuk dicocokkan dengan narasi...`);

  const candidates: SmartMatchCandidateImage[] = [];
  for (const ref of rawImageRefs) {
    const media = await getMediaBlobFromDb(ref.blobId);
    if (!media) continue;
    const b64 = await resizeImageBlobToJpegBase64(media.blob, maxSize);
    if (b64) {
      candidates.push({ blobId: ref.blobId, name: ref.name, base64: b64 });
    }
  }

  if (candidates.length < 2) {
    return {
      scenes: durationFit.scenes,
      matchedCount: 0,
      durationAdjustedCount: durationFit.adjustedCount,
      totalDurationSec: durationFit.totalDurationSec,
      visionUsed: false,
      engineLabel: 'Durasi Lokal',
      warning: 'Gambar tidak cukup terbaca dari IndexedDB untuk dicocokkan.',
    };
  }

  const narrations = durationFit.scenes.map((sc) =>
    (sc.narrationText || sc.subtitleText || '').trim(),
  );
  if (narrations.every((n) => !n)) {
    return {
      scenes: durationFit.scenes,
      matchedCount: 0,
      durationAdjustedCount: durationFit.adjustedCount,
      totalDurationSec: durationFit.totalDurationSec,
      visionUsed: false,
      engineLabel: 'Durasi Lokal',
      warning: 'Isi teks narasi terlebih dahulu agar AI dapat mencocokkan gambar yang tepat.',
    };
  }

  const prompt = buildVisionPrompt(narrations, candidates.length);
  onStatus?.('Mencocokkan gambar dengan isi narasi menggunakan AI...');

  let rawResult: { text: string; engine: string } | null = null;
  const errors: string[] = [];

  const userKey = getStoredUserGeminiApiKey();
  if (userKey) {
    try {
      rawResult = await callVisionViaUserApiKey(userKey, candidates, prompt);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (!rawResult) {
    try {
      rawResult = await callVisionViaServerEndpoint(candidates, prompt);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (!rawResult) {
    try {
      rawResult = await callVisionViaFirebaseAiLogic(candidates, prompt);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (!rawResult) {
    return {
      scenes: durationFit.scenes,
      matchedCount: 0,
      durationAdjustedCount: durationFit.adjustedCount,
      totalDurationSec: durationFit.totalDurationSec,
      visionUsed: false,
      engineLabel: 'Durasi Lokal',
      warning:
        'Durasi sudah dipaskan otomatis ke narasi! Untuk pencocokan visual gambar oleh AI di browser Cloudflare, tambahkan Kunci Gemini AI gratis di tab Suara (tombol Atur Kunci AI).',
    };
  }

  let assignments: SmartMatchAssignment[] = [];
  try {
    assignments = parseVisionAssignmentsJson(rawResult.text, durationFit.scenes.length, candidates.length);
  } catch (err) {
    return {
      scenes: durationFit.scenes,
      matchedCount: 0,
      durationAdjustedCount: durationFit.adjustedCount,
      totalDurationSec: durationFit.totalDurationSec,
      visionUsed: false,
      engineLabel: rawResult.engine,
      warning:
        err instanceof Error
          ? `Durasi sudah dipaskan otomatis, namun hasil pencocokan gambar belum terbaca: ${err.message}`
          : 'Durasi sudah dipaskan otomatis, namun hasil pencocokan gambar belum terbaca.',
    };
  }

  const assignmentMap = new Map<number, SmartMatchAssignment>();
  for (const a of assignments) assignmentMap.set(a.sceneIndex, a);

  let matchedCount = 0;
  const remappedScenes: SceneItem[] = durationFit.scenes.map((sc, idx) => {
    const match = assignmentMap.get(idx);
    if (!match) return sc;
    const chosen = candidates[match.imageIndex];
    if (!chosen) return sc;
    if (sc.imageBlobId !== chosen.blobId) {
      matchedCount += 1;
    }
    return {
      ...sc,
      imageBlobId: chosen.blobId,
      imageName: chosen.name,
      imageScale: 1,
      imageOffsetX: 0,
      imageOffsetY: 0,
      imageFit: 'contain',
    };
  });

  return {
    scenes: remappedScenes,
    matchedCount,
    durationAdjustedCount: durationFit.adjustedCount,
    totalDurationSec: durationFit.totalDurationSec,
    visionUsed: true,
    engineLabel: rawResult.engine,
  };
}
