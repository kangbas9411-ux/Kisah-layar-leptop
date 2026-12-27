import type {
  ExportedVideoFile,
  ExportProgressState,
  SceneItem,
  StudioProject,
  VideoResolution,
} from '../types/studio';
import {
  formatFullVideoFileName,
  formatSceneFileName,
  getVideoDimensions,
} from '../utils/format';
import { loadImageElementFromBlob } from './collageService';
import { getSynthesizedMusicWavBlob } from './musicSynthService';
import { getMediaBlobFromDb } from './projectDb';
import { renderSceneFrame } from './videoCanvasRenderer';
import { fixVideoContainerDuration } from './videoDurationFixer';
import { resolveEffectiveSceneDurationSec } from '../utils/sceneDuration';

export interface VideoCodecCapability {
  supported: boolean;
  preferredFormat: 'mp4' | 'webm';
  mimeType: string;
  mp4Supported: boolean;
  webmSupported: boolean;
  requiresWebmConsent: boolean;
  reason?: string;
}

const MP4_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
  'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
  'video/mp4;codecs=avc1.64001F,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.4D401E,mp4a.40.2',
];

const WEBM_MIME_CANDIDATES = [
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
];

const MP4_VIDEO_ONLY_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01F',
  'video/mp4;codecs=avc1.4D401F',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/mp4;codecs=avc1.42E01E',
];

function isMimeSupported(mimeType: string): boolean {
  if (!mimeType || typeof MediaRecorder === 'undefined') return false;
  try {
    return typeof MediaRecorder.isTypeSupported === 'function'
      ? MediaRecorder.isTypeSupported(mimeType)
      : false;
  } catch {
    return false;
  }
}

export function checkVideoExportCapability(): VideoCodecCapability {
  if (typeof MediaRecorder === 'undefined') {
    return {
      supported: false,
      preferredFormat: 'webm',
      mimeType: '',
      mp4Supported: false,
      webmSupported: false,
      requiresWebmConsent: false,
      reason: 'Browser ini tidak mendukung MediaRecorder API untuk ekspor video.',
    };
  }

  let mp4Mime = '';
  for (const candidate of MP4_MIME_CANDIDATES) {
    if (isMimeSupported(candidate)) {
      mp4Mime = candidate;
      break;
    }
  }

  let webmMime = '';
  for (const candidate of WEBM_MIME_CANDIDATES) {
    if (isMimeSupported(candidate)) {
      webmMime = candidate;
      break;
    }
  }

  if (mp4Mime) {
    return {
      supported: true,
      preferredFormat: 'mp4',
      mimeType: mp4Mime,
      mp4Supported: true,
      webmSupported: Boolean(webmMime),
      requiresWebmConsent: false,
    };
  }

  if (webmMime) {
    return {
      supported: true,
      preferredFormat: 'webm',
      mimeType: webmMime,
      mp4Supported: false,
      webmSupported: true,
      requiresWebmConsent: true,
      reason:
        'Browser ini tidak mendukung perekaman MP4 secara langsung melalui MediaRecorder. Format WebM akan digunakan sebagai alternatif yang valid.',
    };
  }

  return {
    supported: false,
    preferredFormat: 'webm',
    mimeType: '',
    mp4Supported: false,
    webmSupported: false,
    requiresWebmConsent: false,
    reason: 'Tidak ditemukan codec MP4 maupun WebM yang didukung browser pada perangkat ini.',
  };
}

interface LoadedSceneAssets {
  scene: SceneItem;
  sceneNumber: number;
  image: HTMLImageElement | null;
  audioBuffer: AudioBuffer | null;
}

async function downscaleLargeImageForExport(
  img: HTMLImageElement,
  maxDim = 1440,
): Promise<HTMLImageElement> {
  const nw = img.naturalWidth || img.width || 0;
  const nh = img.naturalHeight || img.height || 0;
  if (nw <= maxDim && nh <= maxDim) {
    return img;
  }
  if (nw * nh <= 2_000_000 || typeof document === 'undefined') {
    return img;
  }

  const scale = Math.min(1, maxDim / Math.max(nw, nh));
  const targetW = Math.max(16, Math.round((nw * scale) / 2) * 2);
  const targetH = Math.max(16, Math.round((nh * scale) / 2) * 2);

  try {
    const offscreen = document.createElement('canvas');
    offscreen.width = targetW;
    offscreen.height = targetH;
    const ctx = offscreen.getContext('2d');
    if (!ctx || typeof offscreen.toBlob !== 'function') {
      return img;
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const scaledBlob = await new Promise<Blob | null>((resolve) =>
      offscreen.toBlob(resolve, 'image/jpeg', 0.9),
    );
    offscreen.width = 0;
    offscreen.height = 0;
    if (!scaledBlob) {
      return img;
    }
    const scaledImg = await loadImageElementFromBlob(scaledBlob);
    try {
      img.src = '';
    } catch {
      // ignore cleanup failure
    }
    return scaledImg;
  } catch {
    return img;
  }
}

async function loadSceneAssets(
  scenes: SceneItem[],
  audioCtx: AudioContext | null,
  maxImageDim: number,
  signal?: AbortSignal,
): Promise<LoadedSceneAssets[]> {
  const results: LoadedSceneAssets[] = [];
  const imageCache = new Map<string, HTMLImageElement>();
  const audioCache = new Map<string, AudioBuffer>();

  for (let i = 0; i < scenes.length; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Ekspor dibatalkan oleh pengguna.', 'AbortError');
    }
    const scene = scenes[i];
    let image: HTMLImageElement | null = null;
    if (scene.imageBlobId) {
      const cachedImg = imageCache.get(scene.imageBlobId);
      if (cachedImg) {
        image = cachedImg;
      } else {
        const imgRecord = await getMediaBlobFromDb(scene.imageBlobId);
        if (imgRecord) {
          const loadedImg = await loadImageElementFromBlob(imgRecord.blob);
          image = await downscaleLargeImageForExport(loadedImg, maxImageDim);
          imageCache.set(scene.imageBlobId, image);
        }
      }
    }

    let audioBuffer: AudioBuffer | null = null;
    if (scene.audioBlobId && audioCtx) {
      const cachedAudio = audioCache.get(scene.audioBlobId);
      if (cachedAudio) {
        audioBuffer = cachedAudio;
      } else {
        const audioRecord = await getMediaBlobFromDb(scene.audioBlobId);
        if (audioRecord) {
          try {
            const arr = await audioRecord.blob.arrayBuffer();
            audioBuffer = await audioCtx.decodeAudioData(arr.slice(0));
            audioCache.set(scene.audioBlobId, audioBuffer);
          } catch (err) {
            throw new Error(
              `Gagal memproses file audio "${scene.audioName || 'Adegan ' + (i + 1)}": ${
                err instanceof Error ? err.message : 'format tidak dapat didekode'
              }`,
            );
          }
        }
      }
    }

    results.push({
      scene,
      sceneNumber: i + 1,
      image,
      audioBuffer,
    });
  }

  return results;
}

function releaseLoadedSceneImages(assetsList: LoadedSceneAssets[]): void {
  const seen = new Set<HTMLImageElement>();
  for (const item of assetsList) {
    if (item.image && !seen.has(item.image)) {
      seen.add(item.image);
      try {
        item.image.src = '';
      } catch {
        // ignore
      }
    }
  }
}

async function loadProjectBgMusicBuffer(
  project: StudioProject,
  audioCtx: AudioContext | null,
): Promise<AudioBuffer | null> {
  if (!audioCtx) return null;
  const mood = project.backgroundMusicMood ?? 'none';
  if (mood === 'none') return null;

  try {
    let musicBlob: Blob | null = null;
    if (mood === 'custom' && project.backgroundMusicBlobId) {
      const rec = await getMediaBlobFromDb(project.backgroundMusicBlobId);
      musicBlob = rec?.blob ?? null;
    } else if (mood !== 'custom') {
      musicBlob = getSynthesizedMusicWavBlob(mood);
    }
    if (!musicBlob) return null;
    const arr = await musicBlob.arrayBuffer();
    return await audioCtx.decodeAudioData(arr.slice(0));
  } catch {
    return null;
  }
}

interface RenderAttemptConfig {
  mimeType: string;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
  fps: number;
  videoBitsPerSecond?: number;
  timesliceMs?: number;
  includeAudio: boolean;
}

function getOrderedDimensionsForRatio(
  ratio: StudioProject['aspectRatio'],
  resolution: VideoResolution,
): Array<{ width: number; height: number }> {
  const primary = getVideoDimensions(ratio, resolution);
  if (ratio === '9:16') {
    const candidates = [
      primary,
      { width: 720, height: 1280 },
      { width: 576, height: 1024 },
      { width: 432, height: 768 },
    ];
    return deduplicateDimensions(candidates);
  }
  if (ratio === '16:9') {
    const candidates = [
      primary,
      { width: 1280, height: 720 },
      { width: 1024, height: 576 },
      { width: 768, height: 432 },
    ];
    return deduplicateDimensions(candidates);
  }
  const candidates = [
    primary,
    { width: 720, height: 720 },
    { width: 576, height: 576 },
    { width: 480, height: 480 },
  ];
  return deduplicateDimensions(candidates);
}

function deduplicateDimensions(
  list: Array<{ width: number; height: number }>,
): Array<{ width: number; height: number }> {
  const seen = new Set<string>();
  const out: Array<{ width: number; height: number }> = [];
  for (const item of list) {
    const key = `${item.width}x${item.height}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function inferExtensionFromMime(mimeType: string, fallbackExt: 'mp4' | 'webm'): 'mp4' | 'webm' {
  const lower = mimeType.toLowerCase();
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('mp4')) return 'mp4';
  return fallbackExt;
}

function buildRenderAttempts(
  ratio: StudioProject['aspectRatio'],
  resolution: VideoResolution,
  codec: VideoCodecCapability,
  hasAnyAudio: boolean,
): RenderAttemptConfig[] {
  const dimsList = getOrderedDimensionsForRatio(ratio, resolution);
  const primaryDim = dimsList[0];
  const primaryBitrate = resolution === '1080p' ? 5_500_000 : 3_000_000;

  const supportedMp4 = [
    ...(codec.preferredFormat === 'mp4' && codec.mimeType ? [codec.mimeType] : []),
    ...MP4_MIME_CANDIDATES.filter((m) => isMimeSupported(m)),
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  const supportedWebm = [
    ...(codec.preferredFormat === 'webm' && codec.mimeType ? [codec.mimeType] : []),
    ...WEBM_MIME_CANDIDATES.filter((m) => isMimeSupported(m)),
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  const attempts: RenderAttemptConfig[] = [];
  const seenKey = new Set<string>();
  const pushAttempt = (cfg: RenderAttemptConfig) => {
    const key = [
      cfg.mimeType,
      cfg.width,
      cfg.height,
      cfg.fps,
      cfg.videoBitsPerSecond ?? 'auto',
      cfg.timesliceMs ?? 'none',
      cfg.includeAudio ? 'aud' : 'vid',
    ].join('|');
    if (!seenKey.has(key)) {
      seenKey.add(key);
      attempts.push(cfg);
    }
  };

  // 1. Primary requested attempt (keeps exact existing behavior when supported)
  pushAttempt({
    mimeType: codec.mimeType,
    extension: codec.preferredFormat,
    width: primaryDim.width,
    height: primaryDim.height,
    fps: 30,
    videoBitsPerSecond: primaryBitrate,
    timesliceMs: 250,
    includeAudio: true,
  });

  // 2. Alternate supported MP4 codecs / relaxed options at primary dimensions
  if (codec.preferredFormat === 'mp4') {
    for (const mp4Mime of supportedMp4.slice(0, 4)) {
      pushAttempt({
        mimeType: mp4Mime,
        extension: 'mp4',
        width: primaryDim.width,
        height: primaryDim.height,
        fps: 24,
        videoBitsPerSecond: undefined,
        timesliceMs: 1000,
        includeAudio: true,
      });
    }
    // Try omitting audio track on MP4 right away if project has no audio
    if (!hasAnyAudio) {
      const videoOnlyMp4 =
        MP4_VIDEO_ONLY_CANDIDATES.find((m) => isMimeSupported(m)) || supportedMp4[0] || codec.mimeType;
      pushAttempt({
        mimeType: videoOnlyMp4,
        extension: 'mp4',
        width: primaryDim.width,
        height: primaryDim.height,
        fps: 24,
        videoBitsPerSecond: undefined,
        timesliceMs: undefined,
        includeAudio: false,
      });
    }
    // 3. Step down portrait/landscape dimensions for hardware H.264 encoder & low-RAM devices
    for (const dim of dimsList.slice(1)) {
      const scaledBitrate = dim.width <= 480 || dim.height <= 480 ? 1_200_000 : 1_800_000;
      for (const mp4Mime of supportedMp4.slice(0, 2)) {
        pushAttempt({
          mimeType: mp4Mime,
          extension: 'mp4',
          width: dim.width,
          height: dim.height,
          fps: 24,
          videoBitsPerSecond: scaledBitrate,
          timesliceMs: 1000,
          includeAudio: true,
        });
      }
      pushAttempt({
        mimeType: supportedMp4[0] || codec.mimeType,
        extension: 'mp4',
        width: dim.width,
        height: dim.height,
        fps: 24,
        videoBitsPerSecond: undefined,
        timesliceMs: undefined,
        includeAudio: true,
      });
    }
  }

  // 4. WebM fallback (VP8+Opus / VP9+Opus / WebM) — reliable on Android WebView portrait 9:16
  for (const webmMime of supportedWebm.slice(0, 3)) {
    pushAttempt({
      mimeType: webmMime,
      extension: 'webm',
      width: primaryDim.width,
      height: primaryDim.height,
      fps: 24,
      videoBitsPerSecond: 2_200_000,
      timesliceMs: 1000,
      includeAudio: true,
    });
  }
  for (const dim of dimsList.slice(1)) {
    for (const webmMime of supportedWebm.slice(0, 2)) {
      pushAttempt({
        mimeType: webmMime,
        extension: 'webm',
        width: dim.width,
        height: dim.height,
        fps: 24,
        videoBitsPerSecond: undefined,
        timesliceMs: undefined,
        includeAudio: true,
      });
    }
  }

  // 5. Final last-resort video-only / browser-default fallback if all audio+video muxing crashed
  const compactDim = dimsList[dimsList.length - 1] ?? primaryDim;
  for (const webmMime of supportedWebm.slice(0, 2)) {
    pushAttempt({
      mimeType: webmMime,
      extension: 'webm',
      width: compactDim.width,
      height: compactDim.height,
      fps: 20,
      videoBitsPerSecond: undefined,
      timesliceMs: undefined,
      includeAudio: false,
    });
  }
  pushAttempt({
    mimeType: '',
    extension: codec.preferredFormat,
    width: compactDim.width,
    height: compactDim.height,
    fps: 20,
    videoBitsPerSecond: undefined,
    timesliceMs: undefined,
    includeAudio: false,
  });

  return attempts;
}

function extractRecorderErrorMessage(ev: unknown): string {
  const errObj = (ev as { error?: { name?: string; message?: string } } | null | undefined)?.error;
  if (errObj?.message) {
    return `MediaRecorder mengalami kegagalan saat merekam video (${errObj.message}).`;
  }
  if (errObj?.name) {
    return `MediaRecorder mengalami kegagalan saat merekam video (${errObj.name}).`;
  }
  return 'MediaRecorder mengalami kegagalan saat merekam video.';
}

async function renderScenesToVideoBlobSingleAttempt(
  assetsList: LoadedSceneAssets[],
  bgMusicBuffer: AudioBuffer | null,
  project: StudioProject,
  attempt: RenderAttemptConfig,
  onProgress: (state: ExportProgressState) => void,
  progressLabel: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; durationSec: number; mimeType: string; extension: 'mp4' | 'webm' }> {
  const { width, height, fps, includeAudio } = attempt;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  if (typeof canvas.captureStream !== 'function') {
    throw new Error('Browser tidak mendukung canvas.captureStream() untuk merekam video.');
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membuat konteks Canvas 2D untuk ekspor video.');
  }

  const showSubtitle = project.autoSubtitleEnabled !== false;
  // Draw initial frame before creating/capturing stream with fadeInEnabled: false so
  // frame 0 (used by Gallery & Facebook as thumbnail) is always bright and visible.
  renderSceneFrame(ctx, {
    scene: assetsList[0].scene,
    sceneNumber: assetsList[0].sceneNumber,
    image: assetsList[0].image,
    defaultSubtitleStyle: project.defaultSubtitleStyle,
    elapsedSec: 0,
    canvasWidth: width,
    canvasHeight: height,
    showSubtitle,
    fadeInEnabled: false,
  });

  const videoStream = canvas.captureStream(fps);

  const AudioCtx =
    includeAudio &&
    (window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
  const audioCtx = AudioCtx ? new AudioCtx() : null;
  if (audioCtx && audioCtx.state === 'suspended') {
    await Promise.race([
      audioCtx.resume().catch(() => undefined),
      new Promise<void>((r) => setTimeout(r, 350)),
    ]);
  }

  const combinedStream = new MediaStream();
  videoStream.getVideoTracks().forEach((track) => combinedStream.addTrack(track));

  let audioDestination: MediaStreamAudioDestinationNode | null = null;
  let silentOsc: OscillatorNode | null = null;
  const activeSources: AudioBufferSourceNode[] = [];
  let recorder: MediaRecorder | null = null;

  const cleanup = () => {
    for (const src of activeSources) {
      try {
        src.stop();
      } catch {
        // ignore already stopped
      }
    }
    if (silentOsc) {
      try {
        silentOsc.stop();
      } catch {
        // ignore
      }
    }
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        recorder.stop();
      } catch {
        // ignore
      }
    }
    videoStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
    if (audioDestination) {
      try {
        audioDestination.stream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
    }
    if (audioCtx) {
      audioCtx.close().catch(() => undefined);
    }
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // ignore
    }
  };

  try {
    if (audioCtx) {
      audioDestination = audioCtx.createMediaStreamDestination();
      // Keep audio track continuously alive across silent scenes
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      silentOsc = audioCtx.createOscillator();
      silentOsc.connect(silentGain);
      silentGain.connect(audioDestination);
      silentOsc.start();

      audioDestination.stream.getAudioTracks().forEach((track) => combinedStream.addTrack(track));
    }

    const effectiveDurations = assetsList.map((item) =>
      resolveEffectiveSceneDurationSec(
        item.scene,
        item.audioBuffer?.duration ?? null,
        project.voicePreference.rate,
      ),
    );
    const totalDurationSec = effectiveDurations.reduce((sum, dur) => sum + dur, 0);

    const recorderOptions: MediaRecorderOptions = {};
    if (attempt.mimeType) {
      recorderOptions.mimeType = attempt.mimeType;
    }
    if (attempt.videoBitsPerSecond) {
      recorderOptions.videoBitsPerSecond = attempt.videoBitsPerSecond;
    }

    recorder = new MediaRecorder(
      combinedStream,
      Object.keys(recorderOptions).length > 0 ? recorderOptions : undefined,
    );

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    let recorderError: Error | null = null;
    const stopPromise = new Promise<Blob>((resolve, reject) => {
      if (!recorder) {
        reject(new Error('MediaRecorder tidak tersedia.'));
        return;
      }
      recorder.onstop = () => {
        if (recorderError) {
          reject(recorderError);
          return;
        }
        const resolvedMime =
          recorder?.mimeType || attempt.mimeType || `video/${attempt.extension}`;
        const resultBlob = new Blob(chunks, { type: resolvedMime });
        if (resultBlob.size === 0) {
          reject(new Error('File video hasil rekaman berukuran 0 byte.'));
          return;
        }
        resolve(resultBlob);
      };
      recorder.onerror = (ev) => {
        recorderError = new Error(extractRecorderErrorMessage(ev));
        reject(recorderError);
      };
    });
    // Prevent unhandled rejection if error fires before await stopPromise
    stopPromise.catch(() => undefined);

    if (typeof attempt.timesliceMs === 'number') {
      recorder.start(attempt.timesliceMs);
    } else {
      recorder.start();
    }

    if (audioCtx && audioDestination) {
      let cursorOffsetSec = 0;
      const baseAudioTime = audioCtx.currentTime + 0.04;

      if (bgMusicBuffer) {
        const musicSource = audioCtx.createBufferSource();
        musicSource.buffer = bgMusicBuffer;
        musicSource.loop = true;
        const musicGain = audioCtx.createGain();
        musicGain.gain.value = Math.max(0, Math.min(1, project.backgroundMusicVolume ?? 0.22));
        musicSource.connect(musicGain);
        musicGain.connect(audioDestination);
        musicSource.start(baseAudioTime, 0, totalDurationSec);
        activeSources.push(musicSource);
      }

      for (let aIdx = 0; aIdx < assetsList.length; aIdx += 1) {
        const asset = assetsList[aIdx];
        const sceneDur = effectiveDurations[aIdx];
        if (asset.audioBuffer) {
          const source = audioCtx.createBufferSource();
          source.buffer = asset.audioBuffer;
          const gainNode = audioCtx.createGain();
          gainNode.gain.value = Math.max(0, Math.min(1, asset.scene.audioVolume));
          source.connect(gainNode);
          gainNode.connect(audioDestination);

          const playDur = Math.min(sceneDur, asset.audioBuffer.duration);
          source.start(baseAudioTime + cursorOffsetSec, 0, playDur);
          activeSources.push(source);
        }
        cursorOffsetSec += sceneDur;
      }
    }

    const startWallMs = performance.now();
    const totalMs = totalDurationSec * 1000;
    const frameIntervalMs = 1000 / fps;

    // Precompute cumulative scene time windows
    const windows: Array<{ startSec: number; endSec: number; asset: LoadedSceneAssets }> = [];
    let acc = 0;
    for (let aIdx = 0; aIdx < assetsList.length; aIdx += 1) {
      const asset = assetsList[aIdx];
      const dur = effectiveDurations[aIdx];
      windows.push({ startSec: acc, endSec: acc + dur, asset });
      acc += dur;
    }

    while (true) {
      if (signal?.aborted) {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        throw new DOMException('Ekspor dibatalkan oleh pengguna.', 'AbortError');
      }
      if (recorderError) {
        throw recorderError;
      }

      const frameDrawStart = performance.now();
      const elapsedMs = frameDrawStart - startWallMs;
      const elapsedSec = Math.min(totalDurationSec, elapsedMs / 1000);

      let activeWindowIdx = windows.length - 1;
      for (let i = 0; i < windows.length; i += 1) {
        if (elapsedSec <= windows[i].endSec || i === windows.length - 1) {
          activeWindowIdx = i;
          break;
        }
      }
      const win = windows[activeWindowIdx];
      const localElapsedSec = Math.max(0, elapsedSec - win.startSec);

      renderSceneFrame(ctx, {
        scene: win.asset.scene,
        sceneNumber: win.asset.sceneNumber,
        image: win.asset.image,
        defaultSubtitleStyle: project.defaultSubtitleStyle,
        elapsedSec: localElapsedSec,
        canvasWidth: width,
        canvasHeight: height,
        showSubtitle,
        fadeInEnabled: activeWindowIdx > 0,
      });

      const pct = Math.min(99, Math.round((elapsedMs / Math.max(1, totalMs)) * 100));
      onProgress({
        active: true,
        label: progressLabel,
        percent: pct,
        currentSceneIndex: activeWindowIdx + 1,
        totalScenes: assetsList.length,
      });

      if (elapsedMs >= totalMs) {
        break;
      }

      const drawCostMs = performance.now() - frameDrawStart;
      const waitMs = Math.max(4, frameIntervalMs - drawCostMs);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    if (recorderError) {
      throw recorderError;
    }

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }

    const rawBlob = await Promise.race([
      stopPromise,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('MediaRecorder tidak merespons saat menyelesaikan rekaman.')),
          12_000,
        ),
      ),
    ]);

    const actualElapsedSec = Math.max(0.5, (performance.now() - startWallMs) / 1000);
    const durationForHeader = Math.max(totalDurationSec, Math.min(actualElapsedSec, totalDurationSec + 2));
    const finalMime =
      rawBlob.type || recorder.mimeType || attempt.mimeType || `video/${attempt.extension}`;
    const finalExt = inferExtensionFromMime(finalMime, attempt.extension);
    const blob = await fixVideoContainerDuration(rawBlob, durationForHeader, finalExt);

    onProgress({
      active: false,
      label: 'Selesai',
      percent: 100,
      currentSceneIndex: assetsList.length,
      totalScenes: assetsList.length,
    });

    return {
      blob,
      durationSec: totalDurationSec,
      mimeType: blob.type || finalMime,
      extension: finalExt,
    };
  } finally {
    cleanup();
  }
}

async function renderScenesToVideoBlobWithFallback(
  assetsList: LoadedSceneAssets[],
  bgMusicBuffer: AudioBuffer | null,
  project: StudioProject,
  resolution: VideoResolution,
  codec: VideoCodecCapability,
  onProgress: (state: ExportProgressState) => void,
  progressLabel: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; durationSec: number; mimeType: string; extension: 'mp4' | 'webm' }> {
  const hasAnyAudio = Boolean(bgMusicBuffer) || assetsList.some((a) => Boolean(a.audioBuffer));
  const attempts = buildRenderAttempts(project.aspectRatio, resolution, codec, hasAnyAudio);

  let lastError: unknown = null;
  for (let i = 0; i < attempts.length; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Ekspor dibatalkan oleh pengguna.', 'AbortError');
    }
    const attempt = attempts[i];
    const label =
      i === 0
        ? progressLabel
        : `${progressLabel} (menyesuaikan format ${attempt.extension.toUpperCase()} ${attempt.width}×${attempt.height})`;

    try {
      return await renderScenesToVideoBlobSingleAttempt(
        assetsList,
        bgMusicBuffer,
        project,
        attempt,
        onProgress,
        label,
        signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastError = err;
    }
  }

  throw (lastError instanceof Error
    ? lastError
    : new Error('MediaRecorder mengalami kegagalan saat merekam video.'));
}

export async function exportSingleSceneVideo(
  project: StudioProject,
  sceneIndex: number,
  resolution: VideoResolution,
  codec: VideoCodecCapability,
  onProgress: (state: ExportProgressState) => void,
  signal?: AbortSignal,
): Promise<ExportedVideoFile> {
  if (!codec.supported || !codec.mimeType) {
    throw new Error(codec.reason || 'Codec video tidak tersedia.');
  }
  const scene = project.scenes[sceneIndex];
  if (!scene) {
    throw new Error('Adegan tidak ditemukan.');
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const probeCtx = AudioCtx ? new AudioCtx() : null;
  const primaryDim = getVideoDimensions(project.aspectRatio, resolution);
  const maxImgDim = Math.max(primaryDim.width, primaryDim.height, 1440);
  let assets: LoadedSceneAssets[] = [];
  let bgMusicBuffer: AudioBuffer | null = null;
  try {
    assets = await loadSceneAssets([scene], probeCtx, maxImgDim, signal);
    assets[0].sceneNumber = sceneIndex + 1;
    bgMusicBuffer = await loadProjectBgMusicBuffer(project, probeCtx);
  } finally {
    if (probeCtx) {
      await probeCtx.close().catch(() => undefined);
    }
  }

  try {
    const label = `Merender Adegan ${sceneIndex + 1}...`;
    const { blob, durationSec, mimeType, extension } = await renderScenesToVideoBlobWithFallback(
      assets,
      bgMusicBuffer,
      project,
      resolution,
      codec,
      onProgress,
      label,
      signal,
    );

    return {
      id: scene.id,
      fileName: formatSceneFileName(sceneIndex + 1, extension),
      mimeType,
      extension,
      blob,
      sizeBytes: blob.size,
      durationSec,
      sceneNumber: sceneIndex + 1,
    };
  } finally {
    releaseLoadedSceneImages(assets);
  }
}

export async function exportFullMergedVideo(
  project: StudioProject,
  resolution: VideoResolution,
  codec: VideoCodecCapability,
  onProgress: (state: ExportProgressState) => void,
  signal?: AbortSignal,
): Promise<ExportedVideoFile> {
  if (!codec.supported || !codec.mimeType) {
    throw new Error(codec.reason || 'Codec video tidak tersedia.');
  }
  if (project.scenes.length === 0) {
    throw new Error('Tidak ada adegan untuk diekspor.');
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const probeCtx = AudioCtx ? new AudioCtx() : null;
  const primaryDim = getVideoDimensions(project.aspectRatio, resolution);
  const maxImgDim = project.scenes.length > 10 ? Math.max(primaryDim.width, primaryDim.height) : 1440;
  let assets: LoadedSceneAssets[] = [];
  let bgMusicBuffer: AudioBuffer | null = null;
  try {
    assets = await loadSceneAssets(project.scenes, probeCtx, maxImgDim, signal);
    bgMusicBuffer = await loadProjectBgMusicBuffer(project, probeCtx);
  } finally {
    if (probeCtx) {
      await probeCtx.close().catch(() => undefined);
    }
  }

  try {
    const { blob, durationSec, mimeType, extension } = await renderScenesToVideoBlobWithFallback(
      assets,
      bgMusicBuffer,
      project,
      resolution,
      codec,
      onProgress,
      'Menggabungkan seluruh adegan menjadi video penuh...',
      signal,
    );

    return {
      id: `full_${project.id}`,
      fileName: formatFullVideoFileName(extension),
      mimeType,
      extension,
      blob,
      sizeBytes: blob.size,
      durationSec,
    };
  } finally {
    releaseLoadedSceneImages(assets);
  }
}

export async function exportSeparateSceneVideos(
  project: StudioProject,
  resolution: VideoResolution,
  codec: VideoCodecCapability,
  onProgress: (state: ExportProgressState) => void,
  signal?: AbortSignal,
  onEachSceneExported?: (video: ExportedVideoFile) => void,
): Promise<ExportedVideoFile[]> {
  if (project.scenes.length === 0) {
    throw new Error('Tidak ada adegan untuk diekspor.');
  }

  const results: ExportedVideoFile[] = [];
  const total = project.scenes.length;

  for (let i = 0; i < total; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Ekspor dibatalkan oleh pengguna.', 'AbortError');
    }

    const file = await exportSingleSceneVideo(
      project,
      i,
      resolution,
      codec,
      (innerState) => {
        const overallPct = Math.round(((i + innerState.percent / 100) / total) * 100);
        onProgress({
          active: true,
          label: `Membuat video terpisah: Adegan ${i + 1} dari ${total}`,
          percent: Math.min(99, overallPct),
          currentSceneIndex: i + 1,
          totalScenes: total,
        });
      },
      signal,
    );
    results.push(file);
    onEachSceneExported?.(file);
  }

  onProgress({
    active: false,
    label: `Selesai membuat ${results.length} file video terpisah`,
    percent: 100,
    currentSceneIndex: total,
    totalScenes: total,
  });

  return results;
}
