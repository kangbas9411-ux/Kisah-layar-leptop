import type { TtsWorkerEnv } from './ttsHandler';

const GEMINI_VISION_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    },
  });
}

export async function handleAiMatchRequest(
  request: Request,
  env: TtsWorkerEnv = {},
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return jsonRes({}, 204);
  }
  if (request.method !== 'POST') {
    return jsonRes({ error: 'Metode tidak didukung. Gunakan POST.' }, 405);
  }

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonRes(
      {
        error:
          'Server Cloudflare belum memiliki GEMINI_API_KEY untuk analisis gambar AI. Masukkan Kunci Gemini AI gratis di tombol Atur Kunci AI.',
      },
      501,
    );
  }

  let body: {
    prompt?: string;
    images?: Array<{ label: string; base64: string; mimeType?: string }>;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonRes({ error: 'Format JSON tidak valid.' }, 400);
  }

  const prompt = String(body.prompt ?? '').trim();
  const images = Array.isArray(body.images) ? body.images.slice(0, 40) : [];
  if (!prompt || images.length === 0) {
    return jsonRes({ error: 'Data narasi atau gambar tidak lengkap.' }, 400);
  }

  const parts: Array<Record<string, unknown>> = [];
  for (const img of images) {
    parts.push({ text: `GAMBAR ${img.label}:` });
    parts.push({
      inlineData: {
        mimeType: img.mimeType || 'image/jpeg',
        data: img.base64,
      },
    });
  }
  parts.push({ text: prompt });

  let lastError = 'Gemini Vision tidak mengembalikan hasil.';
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
      const errBody = await res.text().catch(() => '');
      lastError = `HTTP ${res.status} (${modelName}): ${errBody.slice(0, 200)}`;
      if (res.status === 404 || res.status === 400) continue;
      return jsonRes({ error: lastError }, res.status);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    if (text) {
      return jsonRes({ ok: true, model: modelName, text });
    }
  }

  return jsonRes({ error: lastError }, 502);
}
