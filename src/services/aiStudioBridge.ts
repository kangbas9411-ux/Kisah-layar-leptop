import type {
  BackgroundMusicMood,
  SocialAccountStatus,
  SocialPlatformId,
} from '../types/studio';
import { base64ToBlob, blobToBase64, createId, normalizeFileMimeType } from '../utils/format';
import {
  generateLocalAutoNarration,
  generateLocalYouTubeSeo,
} from '../utils/localStudioFallback';
import { loadSocialVaultFromDb, saveSocialVaultToDb } from './projectDb';
import {
  connectFacebookAccountWeb,
  connectYouTubeTokenWeb,
  disconnectFacebookAccountWeb,
  disconnectYouTubeAccountWeb,
  getPlatformUploadPageUrl,
  overlayWebSocialState,
  refreshYouTubeSessionWeb,
  selectFacebookPageWeb,
  selectYouTubeAccountWeb,
  startYouTubeWebOAuthPopup,
  uploadVideoToSocialPlatformWeb,
} from './webSocialService';

export interface NativeTtsVoiceItem {
  voiceURI: string;
  name: string;
  rawName: string;
  lang: string;
  local: boolean;
}

export interface GeneratedSceneScript {
  sceneNumber: number;
  narrationText: string;
  subtitleText: string;
}

export interface GeneratedAutoNarrationResult {
  title: string;
  recommendedMood?: BackgroundMusicMood;
  scenes: GeneratedSceneScript[];
}

export interface YouTubeSeoResult {
  title: string;
  description: string;
  tags: string;
  thumbnailHeadline?: string;
  recommendedSceneNumber?: number;
}

interface AndroidStudioBridgeApi {
  setCanNavigateBack?: (canBack: boolean) => void;
  openExternalUrl?: (url: string) => void;
  beginFileTransfer?: (transferId: string, fileName: string) => void;
  appendFileChunk?: (transferId: string, base64Chunk: string) => void;
  abortFileTransfer?: (transferId: string) => void;
  finishSaveFile?: (callbackId: string, transferId: string, fileName: string, mimeType: string) => void;
  finishShareFile?: (callbackId: string, transferId: string, fileName: string, mimeType: string) => void;
  saveFile?: (fileName: string, mimeType: string, base64Data: string) => void;
  shareFile?: (fileName: string, mimeType: string, base64Data: string) => void;
  getTtsVoices?: (callbackId: string) => void;
  speakTtsPreview?: (
    text: string,
    voiceName: string,
    rate: number,
    pitch: number,
    geminiVoice: string,
  ) => void;
  stopTtsPreview?: () => void;
  synthesizeTtsWav?: (
    callbackId: string,
    text: string,
    voiceName: string,
    rate: number,
    pitch: number,
    geminiVoice: string,
    allowGemini: boolean,
  ) => void;
  generateAiNarration?: (callbackId: string, payloadJson: string) => void;
  generateYouTubeSeo?: (callbackId: string, payloadJson: string) => void;
  getSocialAccountStatus?: (callbackId: string) => void;
  startYouTubeOAuth?: (
    callbackId: string,
    clientId: string,
    clientSecret: string,
    targetPlatform: string,
    oauthClientType: string,
  ) => void;
  connectYouTubeToken?: (
    callbackId: string,
    accessToken: string,
    clientId: string,
    clientSecret: string,
    targetPlatform: string,
  ) => void;
  refreshYouTubeSession?: (callbackId: string, targetPlatform: string) => void;
  selectYouTubeAccount?: (
    callbackId: string,
    channelId: string,
    targetPlatform: string,
  ) => void;
  disconnectYouTube?: (callbackId: string, channelId: string, targetPlatform: string) => void;
  connectFacebookAccount?: (callbackId: string, accessToken: string, pageId: string) => void;
  selectFacebookPage?: (callbackId: string, pageId: string) => void;
  disconnectFacebook?: (callbackId: string) => void;
  savePlatformLink?: (callbackId: string, platform: string, link: string) => void;
  saveYouTubeCredentials?: (
    callbackId: string,
    clientId: string,
    clientSecret: string,
    accessToken: string,
    targetPlatform: string,
    oauthClientType: string,
  ) => void;
  clearYouTubeCredentials?: (callbackId: string, targetPlatform: string) => void;
  saveFacebookCredentials?: (callbackId: string, pageId: string, accessToken: string) => void;
  clearFacebookCredentials?: (callbackId: string) => void;
  finishUploadSocial?: (
    callbackId: string,
    transferId: string,
    fileName: string,
    mimeType: string,
    platform: string,
    metadataJson: string,
  ) => void;
  finishShareSocialApp?: (
    callbackId: string,
    transferId: string,
    fileName: string,
    mimeType: string,
    platform: string,
    title: string,
    description: string,
  ) => void;
}

interface BridgePendingEntry {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: number;
}

const pendingCalls = new Map<string, BridgePendingEntry>();
let seqCounter = 1;

function ensureResolverInstalled() {
  const win = window as unknown as {
    __kisahBridgeResolve?: (callbackId: string, jsonStr: string) => void;
  };
  if (typeof win.__kisahBridgeResolve !== 'function') {
    win.__kisahBridgeResolve = (callbackId: string, jsonStr: string) => {
      const pending = pendingCalls.get(callbackId);
      if (!pending) return;
      pendingCalls.delete(callbackId);
      window.clearTimeout(pending.timer);
      try {
        const parsed = JSON.parse(jsonStr) as {
          ok?: boolean;
          error?: string;
          data?: unknown;
          voices?: unknown;
        };
        if (parsed.ok) {
          pending.resolve(parsed.data ?? parsed.voices ?? parsed);
        } else {
          pending.reject(new Error(parsed.error || 'Operasi Android gagal.'));
        }
      } catch (err) {
        pending.reject(err);
      }
    };
  }
}

function getBridge(): AndroidStudioBridgeApi | undefined {
  return (window as unknown as { AndroidBridge?: AndroidStudioBridgeApi }).AndroidBridge;
}

function callNativeAsync<T>(
  invoker: (bridge: AndroidStudioBridgeApi, callbackId: string) => void,
  timeoutMs = 55_000,
): Promise<T> {
  const bridge = getBridge();
  if (!bridge) {
    return Promise.reject(new Error('Fitur ini belum tersedia di sesi browser saat ini.'));
  }
  ensureResolverInstalled();

  const callbackId = `cb_${Date.now()}_${seqCounter++}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pendingCalls.delete(callbackId);
      reject(new Error('Waktu tunggu permintaan melebihi batas. Silakan coba lagi.'));
    }, timeoutMs);

    pendingCalls.set(callbackId, {
      resolve: resolve as (v: unknown) => void,
      reject,
      timer,
    });

    try {
      invoker(bridge, callbackId);
    } catch (err) {
      pendingCalls.delete(callbackId);
      window.clearTimeout(timer);
      reject(err);
    }
  });
}

export function isAndroidNativeBridgeAvailable(): boolean {
  const bridge = getBridge();
  return Boolean(bridge && typeof bridge.synthesizeTtsWav === 'function');
}

export function syncAndroidBackHandler(canGoBack: boolean): void {
  const bridge = getBridge();
  bridge?.setCanNavigateBack?.(canGoBack);
}

export function openExternalUrl(url: string): void {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  const bridge = getBridge();
  if (bridge && typeof bridge.openExternalUrl === 'function') {
    bridge.openExternalUrl(trimmed);
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(trimmed, '_blank', 'noopener,noreferrer');
  }
}

export function isGeminiAiBridgeAvailable(): boolean {
  const bridge = getBridge();
  return Boolean(bridge && typeof bridge.generateAiNarration === 'function');
}

export async function getAndroidTtsVoices(): Promise<NativeTtsVoiceItem[]> {
  const bridge = getBridge();
  if (!bridge || typeof bridge.getTtsVoices !== 'function') {
    return [];
  }
  const voices = await callNativeAsync<NativeTtsVoiceItem[]>(
    (b, id) => b.getTtsVoices?.(id),
    8_000,
  );
  return Array.isArray(voices) ? voices : [];
}

export function speakAndroidTtsPreview(
  text: string,
  voiceName: string,
  rate = 1,
  pitch = 1,
  geminiVoice = 'Charon',
): boolean {
  const bridge = getBridge();
  if (bridge && typeof bridge.speakTtsPreview === 'function') {
    bridge.speakTtsPreview(text, voiceName, rate, pitch, geminiVoice);
    return true;
  }
  return false;
}

export function stopAndroidTtsPreview(): void {
  const bridge = getBridge();
  bridge?.stopTtsPreview?.();
}

export async function synthesizeSpeechAudioWav(params: {
  text: string;
  voiceName?: string | null;
  rate?: number;
  pitch?: number;
  geminiVoice?: string | null;
  allowGemini?: boolean;
}): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Isi teks narasi terlebih dahulu agar suara dapat dibuat.');
  }
  const res = await callNativeAsync<{
    base64: string;
    mimeType: string;
    durationSec: number;
  }>((b, id) => {
    if (typeof b.synthesizeTtsWav !== 'function') {
      throw new Error(
        'Sintesis file audio otomatis tersedia di aplikasi Android. Di browser desktop, gunakan Rekam Suara atau Unggah Audio.',
      );
    }
    b.synthesizeTtsWav(
      id,
      cleanText,
      params.voiceName ?? '',
      params.rate ?? 1,
      params.pitch ?? 1,
      params.geminiVoice ?? 'Charon',
      params.allowGemini ?? true,
    );
  });

  const blob = base64ToBlob(res.base64, res.mimeType || 'audio/wav');
  return {
    blob,
    mimeType: res.mimeType || 'audio/wav',
    durationSec: Math.max(1.5, Number((res.durationSec || 4).toFixed(2))),
  };
}

export async function resizeImageBlobToJpegBase64(blob: Blob, maxSide = 448): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal memuat gambar'));
      el.src = url;
    });
    const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(64, Math.round((img.naturalWidth || 320) * ratio));
    const h = Math.max(64, Math.round((img.naturalHeight || 320) * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    return dataUrl.split(',')[1] ?? '';
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function generateGeminiAutoNarration(params: {
  prompt: string;
  style: string;
  sceneCount: number;
  existingNarrations: string[];
  sceneImages: Array<{ sceneNumber: number; base64: string }>;
}): Promise<GeneratedAutoNarrationResult> {
  const bridge = getBridge();
  if (!bridge || typeof bridge.generateAiNarration !== 'function') {
    const local = generateLocalAutoNarration({
      prompt: params.prompt,
      style: params.style,
      sceneCount: params.sceneCount,
      existingNarrations: params.existingNarrations,
    });
    return {
      title: local.title,
      recommendedMood: local.recommendedMood,
      scenes: local.scenes,
    };
  }

  const payload = JSON.stringify({
    prompt: params.prompt,
    style: params.style,
    sceneCount: params.sceneCount,
    existingNarrations: params.existingNarrations,
    imagesBase64: params.sceneImages,
  });

  return callNativeAsync<GeneratedAutoNarrationResult>(
    (b, id) => {
      b.generateAiNarration?.(id, payload);
    },
    65_000,
  );
}

export function isYouTubeSeoBridgeAvailable(): boolean {
  const bridge = getBridge();
  return Boolean(bridge && typeof bridge.generateYouTubeSeo === 'function');
}

export async function generateGeminiYouTubeSeo(params: {
  projectTitle: string;
  platform: SocialPlatformId;
  style?: string;
  rawStory?: string;
  aiPrompt?: string;
  narrations: string[];
}): Promise<YouTubeSeoResult> {
  const bridge = getBridge();
  if (!bridge || typeof bridge.generateYouTubeSeo !== 'function') {
    const local = generateLocalYouTubeSeo(params);
    return {
      title: local.title,
      description: local.description,
      tags: local.tags,
      thumbnailHeadline: local.thumbnailHeadline,
      recommendedSceneNumber: local.recommendedSceneNumber,
    };
  }

  const payload = JSON.stringify({
    projectTitle: params.projectTitle,
    platform: params.platform,
    style: params.style ?? 'Otomatis',
    rawStory: params.rawStory ?? '',
    aiPrompt: params.aiPrompt ?? '',
    narrations: params.narrations,
  });

  return callNativeAsync<YouTubeSeoResult>(
    (b, id) => {
      b.generateYouTubeSeo?.(id, payload);
    },
    65_000,
  );
}

const TRANSFER_CHUNK_BYTES = 393_216; // 384 KB, exact multiple of 3

async function streamBlobToNativeBridge(
  blob: Blob,
  fileName: string,
  mode: 'save' | 'share',
): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge) return false;
  const cleanMime = normalizeFileMimeType(blob.type, fileName);

  const canChunk =
    typeof bridge.beginFileTransfer === 'function' &&
    typeof bridge.appendFileChunk === 'function' &&
    (mode === 'save'
      ? typeof bridge.finishSaveFile === 'function'
      : typeof bridge.finishShareFile === 'function');

  if (canChunk) {
    const transferId = createId('xfer');
    bridge.beginFileTransfer!(transferId, fileName);
    try {
      for (let offset = 0; offset < blob.size; offset += TRANSFER_CHUNK_BYTES) {
        const slice = blob.slice(offset, Math.min(offset + TRANSFER_CHUNK_BYTES, blob.size));
        const chunkB64 = await blobToBase64(slice);
        if (chunkB64) {
          bridge.appendFileChunk!(transferId, chunkB64);
        }
      }
      await callNativeAsync(
        (b, callbackId) => {
          if (mode === 'save') {
            b.finishSaveFile?.(callbackId, transferId, fileName, cleanMime);
          } else {
            b.finishShareFile?.(callbackId, transferId, fileName, cleanMime);
          }
        },
        120_000,
      );
      return true;
    } catch (err) {
      bridge.abortFileTransfer?.(transferId);
      throw err;
    }
  }

  if (mode === 'save' && typeof bridge.saveFile === 'function') {
    const base64 = await blobToBase64(blob);
    bridge.saveFile(fileName, cleanMime, base64);
    return true;
  }
  if (mode === 'share' && typeof bridge.shareFile === 'function') {
    const base64 = await blobToBase64(blob);
    bridge.shareFile(fileName, cleanMime, base64);
    return true;
  }
  return false;
}

export async function saveBlobNative(blob: Blob, fileName: string): Promise<boolean> {
  return streamBlobToNativeBridge(blob, fileName, 'save');
}

export async function shareBlobNative(blob: Blob, fileName: string): Promise<boolean> {
  if (await streamBlobToNativeBridge(blob, fileName, 'share')) {
    return true;
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const cleanMime = normalizeFileMimeType(blob.type, fileName);
    const file = new File([blob], fileName, { type: cleanMime });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: fileName,
        files: [file],
      });
      return true;
    }
  }
  return false;
}

export const DEFAULT_SOCIAL_STATUS: SocialAccountStatus = {
  youtube: {
    connected: false,
    clientId: '',
    clientSecret: '',
    hasClientSecret: false,
    oauthClientType: 'desktop',
    accessToken: '',
    channelId: '',
    channelTitle: '',
    hasRefreshToken: false,
    savedLink: '',
    accounts: [],
  },
  youtube_shorts: {
    connected: false,
    clientId: '',
    clientSecret: '',
    hasClientSecret: false,
    oauthClientType: 'desktop',
    accessToken: '',
    channelId: '',
    channelTitle: '',
    hasRefreshToken: false,
    savedLink: '',
    accounts: [],
  },
  facebook: {
    connected: false,
    pageId: '',
    pageName: '',
    accessToken: '',
    hasAccessToken: false,
    pages: [],
    savedLink: '',
  },
  appInfo: {
    packageName: 'com.aistudio.applet.rikchq',
    sha1: '58:99:B0:78:0F:76:5A:05:1D:92:62:51:12:45:F6:B7:18:D1:51:4B',
  },
};

export interface SocialVaultSnapshot {
  youtube: {
    clientId: string;
    clientSecret: string;
    accessToken: string;
    savedLink: string;
    mode: 'api' | 'link';
    oauthClientType?: 'desktop' | 'android';
  };
  youtube_shorts: {
    clientId: string;
    clientSecret: string;
    accessToken: string;
    savedLink: string;
    mode: 'api' | 'link';
    oauthClientType?: 'desktop' | 'android';
  };
  facebook: {
    pageId: string;
    accessToken: string;
    savedLink: string;
    mode: 'api' | 'link';
  };
}

const DEFAULT_VAULT: SocialVaultSnapshot = {
  youtube: {
    clientId: '',
    clientSecret: '',
    accessToken: '',
    savedLink: '',
    mode: 'api',
    oauthClientType: 'desktop',
  },
  youtube_shorts: {
    clientId: '',
    clientSecret: '',
    accessToken: '',
    savedLink: '',
    mode: 'api',
    oauthClientType: 'desktop',
  },
  facebook: { pageId: '', accessToken: '', savedLink: '', mode: 'api' },
};

const LOCAL_LINKS_KEY = 'kisahlayar_saved_social_links';
const LOCAL_VAULT_KEY = 'kisahlayar_social_vault_v1';

function readLocalSavedLinks(): Partial<Record<SocialPlatformId, string>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_LINKS_KEY);
    return raw ? (JSON.parse(raw) as Partial<Record<SocialPlatformId, string>>) : {};
  } catch {
    return {};
  }
}

function writeLocalSavedLink(platform: SocialPlatformId, normalized: string) {
  try {
    const current = readLocalSavedLinks();
    if (normalized) {
      current[platform] = normalized;
    } else {
      delete current[platform];
    }
    window.localStorage.setItem(LOCAL_LINKS_KEY, JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

function normalizeVaultShape(parsed: Partial<SocialVaultSnapshot> | null | undefined): SocialVaultSnapshot {
  const legacyLinks = readLocalSavedLinks();
  const yt = parsed?.youtube;
  const yts = parsed?.youtube_shorts;
  const fb = parsed?.facebook;
  return {
    youtube: {
      clientId: yt?.clientId ?? '',
      clientSecret: yt?.clientSecret ?? '',
      accessToken: yt?.accessToken ?? '',
      savedLink: yt?.savedLink || legacyLinks.youtube || '',
      mode: yt?.mode === 'link' ? 'link' : 'api',
      oauthClientType: yt?.oauthClientType === 'android' ? 'android' : 'desktop',
    },
    youtube_shorts: {
      clientId: yts?.clientId ?? '',
      clientSecret: yts?.clientSecret ?? '',
      accessToken: yts?.accessToken ?? '',
      savedLink: yts?.savedLink || legacyLinks.youtube_shorts || '',
      mode: yts?.mode === 'link' ? 'link' : 'api',
      oauthClientType: yts?.oauthClientType === 'android' ? 'android' : 'desktop',
    },
    facebook: {
      pageId: fb?.pageId ?? '',
      accessToken: fb?.accessToken ?? '',
      savedLink: fb?.savedLink || legacyLinks.facebook || '',
      mode: fb?.mode === 'link' ? 'link' : 'api',
    },
  };
}

function mergeVaultNonEmpty(primary: SocialVaultSnapshot, secondary: SocialVaultSnapshot): SocialVaultSnapshot {
  return {
    youtube: {
      clientId: primary.youtube.clientId || secondary.youtube.clientId,
      clientSecret: primary.youtube.clientSecret || secondary.youtube.clientSecret,
      accessToken: primary.youtube.accessToken || secondary.youtube.accessToken,
      savedLink: primary.youtube.savedLink || secondary.youtube.savedLink,
      mode: primary.youtube.mode || secondary.youtube.mode,
      oauthClientType: primary.youtube.oauthClientType || secondary.youtube.oauthClientType || 'desktop',
    },
    youtube_shorts: {
      clientId: primary.youtube_shorts.clientId || secondary.youtube_shorts.clientId,
      clientSecret: primary.youtube_shorts.clientSecret || secondary.youtube_shorts.clientSecret,
      accessToken: primary.youtube_shorts.accessToken || secondary.youtube_shorts.accessToken,
      savedLink: primary.youtube_shorts.savedLink || secondary.youtube_shorts.savedLink,
      mode: primary.youtube_shorts.mode || secondary.youtube_shorts.mode,
      oauthClientType:
        primary.youtube_shorts.oauthClientType || secondary.youtube_shorts.oauthClientType || 'desktop',
    },
    facebook: {
      pageId: primary.facebook.pageId || secondary.facebook.pageId,
      accessToken: primary.facebook.accessToken || secondary.facebook.accessToken,
      savedLink: primary.facebook.savedLink || secondary.facebook.savedLink,
      mode: primary.facebook.mode || secondary.facebook.mode,
    },
  };
}

function readLocalVaultSync(): SocialVaultSnapshot {
  try {
    const raw = window.localStorage.getItem(LOCAL_VAULT_KEY);
    if (!raw) return normalizeVaultShape(DEFAULT_VAULT);
    return normalizeVaultShape(JSON.parse(raw) as Partial<SocialVaultSnapshot>);
  } catch {
    return normalizeVaultShape(DEFAULT_VAULT);
  }
}

async function loadVaultFromAllLocalLayers(): Promise<SocialVaultSnapshot> {
  const lsVault = readLocalVaultSync();
  try {
    const dbRaw = await loadSocialVaultFromDb();
    if (!dbRaw) return lsVault;
    const dbVault = normalizeVaultShape(JSON.parse(dbRaw) as Partial<SocialVaultSnapshot>);
    const merged = mergeVaultNonEmpty(lsVault, dbVault);
    try {
      window.localStorage.setItem(LOCAL_VAULT_KEY, JSON.stringify(merged));
    } catch {
      // ignore
    }
    return merged;
  } catch {
    return lsVault;
  }
}

async function persistVaultSnapshot(vault: SocialVaultSnapshot): Promise<void> {
  const serialized = JSON.stringify(vault);
  try {
    window.localStorage.setItem(LOCAL_VAULT_KEY, serialized);
    writeLocalSavedLink('youtube', vault.youtube.savedLink);
    writeLocalSavedLink('youtube_shorts', vault.youtube_shorts.savedLink);
    writeLocalSavedLink('facebook', vault.facebook.savedLink);
  } catch {
    // ignore storage errors
  }
  try {
    await saveSocialVaultToDb(serialized);
  } catch {
    // ignore IndexedDB errors
  }
}

function normalizeSocialLink(platform: SocialPlatformId, rawLink: string): string {
  const trimmed = rawLink.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('@') && platform !== 'facebook') {
    return `https://www.youtube.com/${trimmed}`;
  }
  return `https://${trimmed}`;
}

function mergeStatusWithVault(
  status: SocialAccountStatus,
  vault: SocialVaultSnapshot,
): SocialAccountStatus {
  const ytClientSecret = status.youtube.clientSecret || vault.youtube.clientSecret || '';
  const ytAccessToken = status.youtube.accessToken || vault.youtube.accessToken || '';
  const shortsClientSecret =
    status.youtube_shorts.clientSecret || vault.youtube_shorts.clientSecret || '';
  const shortsAccessToken =
    status.youtube_shorts.accessToken || vault.youtube_shorts.accessToken || '';
  const fbToken = status.facebook.accessToken || vault.facebook.accessToken || '';
  const fbPageId = status.facebook.pageId || vault.facebook.pageId || '';

  return {
    youtube: {
      ...status.youtube,
      clientId: status.youtube.clientId || vault.youtube.clientId || '',
      clientSecret: ytClientSecret,
      hasClientSecret: Boolean(status.youtube.hasClientSecret || ytClientSecret),
      oauthClientType: status.youtube.oauthClientType || vault.youtube.oauthClientType || 'desktop',
      accessToken: ytAccessToken,
      savedLink: status.youtube.savedLink || vault.youtube.savedLink || '',
    },
    youtube_shorts: {
      ...status.youtube_shorts,
      clientId: status.youtube_shorts.clientId || vault.youtube_shorts.clientId || '',
      clientSecret: shortsClientSecret,
      hasClientSecret: Boolean(status.youtube_shorts.hasClientSecret || shortsClientSecret),
      oauthClientType:
        status.youtube_shorts.oauthClientType || vault.youtube_shorts.oauthClientType || 'desktop',
      accessToken: shortsAccessToken,
      savedLink: status.youtube_shorts.savedLink || vault.youtube_shorts.savedLink || '',
    },
    facebook: {
      ...status.facebook,
      pageId: fbPageId,
      accessToken: fbToken,
      hasAccessToken: Boolean(status.facebook.hasAccessToken || fbToken),
      savedLink: status.facebook.savedLink || vault.facebook.savedLink || '',
    },
    appInfo: status.appInfo ?? DEFAULT_SOCIAL_STATUS.appInfo,
  };
}

function extractVaultFromStatus(
  status: SocialAccountStatus,
  prevVault: SocialVaultSnapshot,
): SocialVaultSnapshot {
  return {
    youtube: {
      clientId: status.youtube.clientId || prevVault.youtube.clientId,
      clientSecret: status.youtube.clientSecret || prevVault.youtube.clientSecret,
      accessToken: status.youtube.accessToken || prevVault.youtube.accessToken,
      savedLink: status.youtube.savedLink || prevVault.youtube.savedLink,
      mode: prevVault.youtube.mode,
      oauthClientType:
        status.youtube.oauthClientType || prevVault.youtube.oauthClientType || 'desktop',
    },
    youtube_shorts: {
      clientId: status.youtube_shorts.clientId || prevVault.youtube_shorts.clientId,
      clientSecret: status.youtube_shorts.clientSecret || prevVault.youtube_shorts.clientSecret,
      accessToken: status.youtube_shorts.accessToken || prevVault.youtube_shorts.accessToken,
      savedLink: status.youtube_shorts.savedLink || prevVault.youtube_shorts.savedLink,
      mode: prevVault.youtube_shorts.mode,
      oauthClientType:
        status.youtube_shorts.oauthClientType ||
        prevVault.youtube_shorts.oauthClientType ||
        'desktop',
    },
    facebook: {
      pageId: status.facebook.pageId || prevVault.facebook.pageId,
      accessToken: status.facebook.accessToken || prevVault.facebook.accessToken,
      savedLink: status.facebook.savedLink || prevVault.facebook.savedLink,
      mode: prevVault.facebook.mode,
    },
  };
}

const uploadProgressListeners = new Map<string, (percent: number, label: string) => void>();

function ensureUploadProgressInstalled() {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    __kisahUploadProgress?: (transferId: string, percent: number, label: string) => void;
  };
  if (typeof win.__kisahUploadProgress !== 'function') {
    win.__kisahUploadProgress = (transferId: string, percent: number, label: string) => {
      const listener = uploadProgressListeners.get(transferId);
      if (listener) {
        listener(percent, label);
      }
    };
  }
}

export function isSocialUploadBridgeAvailable(): boolean {
  return true;
}

export function isNativeSocialBridgePresent(): boolean {
  const bridge = getBridge();
  return Boolean(bridge && typeof bridge.finishUploadSocial === 'function');
}

export async function getStoredSocialVault(): Promise<SocialVaultSnapshot> {
  return loadVaultFromAllLocalLayers();
}

export async function saveSocialIntegrationMode(
  platform: SocialPlatformId,
  mode: 'api' | 'link',
): Promise<void> {
  const vault = await loadVaultFromAllLocalLayers();
  const next: SocialVaultSnapshot = {
    ...vault,
    [platform]: {
      ...vault[platform],
      mode,
    },
  };
  await persistVaultSnapshot(next);
}

export async function getSocialAccountStatus(): Promise<SocialAccountStatus> {
  const vault = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();
  if (!bridge || typeof bridge.getSocialAccountStatus !== 'function') {
    return overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vault));
  }
  try {
    let data = await callNativeAsync<SocialAccountStatus>(
      (b, id) => b.getSocialAccountStatus?.(id),
      8_000,
    );

    // Restore any missing keys or links from local/IndexedDB vault into native SharedPreferences
    const restoreCalls: Promise<unknown>[] = [];
    for (const ytPlat of ['youtube', 'youtube_shorts'] as const) {
      const nativeYt = data?.[ytPlat];
      const vYt = vault[ytPlat];
      const missingCid = !nativeYt?.clientId && vYt.clientId;
      const missingSecret = !nativeYt?.clientSecret && vYt.clientSecret;
      const missingToken = !nativeYt?.accessToken && vYt.accessToken;
      if ((missingCid || missingSecret || missingToken) && typeof bridge.saveYouTubeCredentials === 'function') {
        restoreCalls.push(
          callNativeAsync<SocialAccountStatus>(
            (b, id) =>
              b.saveYouTubeCredentials?.(
                id,
                vYt.clientId,
                vYt.clientSecret,
                vYt.accessToken,
                ytPlat,
                vYt.oauthClientType || 'desktop',
              ),
            8_000,
          ).then((updated) => {
            data = updated;
          }),
        );
      }
      if (!nativeYt?.savedLink && vYt.savedLink && typeof bridge.savePlatformLink === 'function') {
        restoreCalls.push(
          callNativeAsync<SocialAccountStatus>(
            (b, id) => b.savePlatformLink?.(id, ytPlat, vYt.savedLink),
            8_000,
          ).then((updated) => {
            data = updated;
          }),
        );
      }
    }
    const missingFbCreds =
      ((!data?.facebook?.pageId && vault.facebook.pageId) ||
        (!data?.facebook?.accessToken && vault.facebook.accessToken)) &&
      typeof bridge.saveFacebookCredentials === 'function';
    if (missingFbCreds) {
      restoreCalls.push(
        callNativeAsync<SocialAccountStatus>(
          (b, id) =>
            b.saveFacebookCredentials?.(id, vault.facebook.pageId, vault.facebook.accessToken),
          8_000,
        ).then((updated) => {
          data = updated;
        }),
      );
    }
    if (!data?.facebook?.savedLink && vault.facebook.savedLink && typeof bridge.savePlatformLink === 'function') {
      restoreCalls.push(
        callNativeAsync<SocialAccountStatus>(
          (b, id) => b.savePlatformLink?.(id, 'facebook', vault.facebook.savedLink),
          8_000,
        ).then((updated) => {
          data = updated;
        }),
      );
    }

    if (restoreCalls.length > 0) {
      await Promise.allSettled(restoreCalls);
    }

    const normalized: SocialAccountStatus = {
      youtube: data?.youtube ?? DEFAULT_SOCIAL_STATUS.youtube,
      youtube_shorts: data?.youtube_shorts ?? DEFAULT_SOCIAL_STATUS.youtube_shorts,
      facebook: data?.facebook ?? DEFAULT_SOCIAL_STATUS.facebook,
    };
    const merged = mergeStatusWithVault(normalized, vault);
    await persistVaultSnapshot(extractVaultFromStatus(merged, vault));
    return merged;
  } catch {
    return mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vault);
  }
}

export async function saveYouTubeCredentials(params: {
  targetPlatform: 'youtube' | 'youtube_shorts';
  clientId: string;
  clientSecret: string;
  accessToken: string;
  oauthClientType?: 'desktop' | 'android';
}): Promise<SocialAccountStatus> {
  const prevVault = await loadVaultFromAllLocalLayers();
  const prevTarget = prevVault[params.targetPlatform];
  const cid = params.clientId.trim() || prevTarget.clientId;
  const secret = params.clientSecret.trim() || prevTarget.clientSecret;
  const cleanedIncomingToken = params.accessToken.trim().replace(/^Bearer\s+/i, '').trim();
  const token = cleanedIncomingToken || prevTarget.accessToken;
  const nativeToken = cleanedIncomingToken;
  const otype = params.oauthClientType ?? prevTarget.oauthClientType ?? 'desktop';

  const updatedVault: SocialVaultSnapshot = {
    ...prevVault,
    [params.targetPlatform]: {
      ...prevTarget,
      clientId: cid,
      clientSecret: secret,
      accessToken: token,
      oauthClientType: otype,
    },
  };
  await persistVaultSnapshot(updatedVault);

  const bridge = getBridge();
  if (bridge && typeof bridge.saveYouTubeCredentials === 'function') {
    const res = await callNativeAsync<SocialAccountStatus>(
      (b, id) =>
        b.saveYouTubeCredentials?.(id, cid, secret, nativeToken, params.targetPlatform, otype),
      8_000,
    );
    return mergeStatusWithVault(res, updatedVault);
  }

  return overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, updatedVault));
}

export async function clearYouTubeCredentials(
  targetPlatform: 'youtube' | 'youtube_shorts',
): Promise<SocialAccountStatus> {
  const prevVault = await loadVaultFromAllLocalLayers();
  const updatedVault: SocialVaultSnapshot = {
    ...prevVault,
    [targetPlatform]: {
      ...prevVault[targetPlatform],
      clientId: '',
      clientSecret: '',
      accessToken: '',
    },
  };
  await persistVaultSnapshot(updatedVault);

  const bridge = getBridge();
  if (bridge && typeof bridge.clearYouTubeCredentials === 'function') {
    const res = await callNativeAsync<SocialAccountStatus>(
      (b, id) => b.clearYouTubeCredentials?.(id, targetPlatform),
      8_000,
    );
    return mergeStatusWithVault(res, updatedVault);
  }
  return mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, updatedVault);
}

export async function saveFacebookCredentials(params: {
  pageId: string;
  accessToken: string;
}): Promise<SocialAccountStatus> {
  const prevVault = await loadVaultFromAllLocalLayers();
  const pid = params.pageId.trim() || prevVault.facebook.pageId;
  const token = params.accessToken.trim() || prevVault.facebook.accessToken;

  const updatedVault: SocialVaultSnapshot = {
    ...prevVault,
    facebook: {
      ...prevVault.facebook,
      pageId: pid,
      accessToken: token,
    },
  };
  await persistVaultSnapshot(updatedVault);

  const bridge = getBridge();
  if (bridge && typeof bridge.saveFacebookCredentials === 'function') {
    const res = await callNativeAsync<SocialAccountStatus>(
      (b, id) => b.saveFacebookCredentials?.(id, pid, token),
      8_000,
    );
    return mergeStatusWithVault(res, updatedVault);
  }

  return overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, updatedVault));
}

export async function clearFacebookCredentials(): Promise<SocialAccountStatus> {
  const prevVault = await loadVaultFromAllLocalLayers();
  const updatedVault: SocialVaultSnapshot = {
    ...prevVault,
    facebook: {
      ...prevVault.facebook,
      pageId: '',
      accessToken: '',
    },
  };
  await persistVaultSnapshot(updatedVault);

  const bridge = getBridge();
  if (bridge && typeof bridge.clearFacebookCredentials === 'function') {
    const res = await callNativeAsync<SocialAccountStatus>(
      (b, id) => b.clearFacebookCredentials?.(id),
      8_000,
    );
    return mergeStatusWithVault(res, updatedVault);
  }
  return mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, updatedVault);
}

export async function startYouTubeOAuth(
  clientId: string,
  clientSecret = '',
  targetPlatform: 'youtube' | 'youtube_shorts' = 'youtube',
  oauthClientType: 'desktop' | 'android' = 'desktop',
): Promise<SocialAccountStatus> {
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const nextVault: SocialVaultSnapshot = {
    ...vaultBefore,
    [targetPlatform]: {
      ...vaultBefore[targetPlatform],
      clientId: clientId.trim() || vaultBefore[targetPlatform].clientId,
      clientSecret:
        oauthClientType === 'android'
          ? vaultBefore[targetPlatform].clientSecret
          : clientSecret.trim() || vaultBefore[targetPlatform].clientSecret,
      oauthClientType,
    },
  };
  await persistVaultSnapshot(nextVault);

  const bridge = getBridge();
  if (!bridge || typeof bridge.startYouTubeOAuth !== 'function') {
    const base = overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, nextVault));
    const webStatus = await startYouTubeWebOAuthPopup({
      clientId: nextVault[targetPlatform].clientId,
      clientSecret: nextVault[targetPlatform].clientSecret,
      targetPlatform,
      baseStatus: base,
    });
    await persistVaultSnapshot(extractVaultFromStatus(webStatus, nextVault));
    return webStatus;
  }

  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => {
      b.startYouTubeOAuth?.(id, clientId, clientSecret, targetPlatform, oauthClientType);
    },
    190_000,
  );
  const merged = mergeStatusWithVault(res, nextVault);
  await persistVaultSnapshot(extractVaultFromStatus(merged, nextVault));
  return merged;
}

export async function connectYouTubeToken(
  accessToken: string,
  clientId = '',
  clientSecret = '',
  targetPlatform: 'youtube' | 'youtube_shorts' = 'youtube',
): Promise<SocialAccountStatus> {
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();

  if (!bridge || typeof bridge.connectYouTubeToken !== 'function') {
    const base = overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vaultBefore));
    const webStatus = await connectYouTubeTokenWeb({
      accessToken,
      clientId: clientId.trim() || vaultBefore[targetPlatform].clientId,
      clientSecret: clientSecret.trim() || vaultBefore[targetPlatform].clientSecret,
      targetPlatform,
      baseStatus: base,
    });
    const nextVault: SocialVaultSnapshot = {
      ...vaultBefore,
      [targetPlatform]: {
        ...vaultBefore[targetPlatform],
        clientId: clientId.trim() || vaultBefore[targetPlatform].clientId,
        clientSecret: clientSecret.trim() || vaultBefore[targetPlatform].clientSecret,
        accessToken: webStatus[targetPlatform].accessToken || accessToken.trim(),
      },
    };
    await persistVaultSnapshot(extractVaultFromStatus(webStatus, nextVault));
    return webStatus;
  }

  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => {
      b.connectYouTubeToken?.(id, accessToken, clientId, clientSecret, targetPlatform);
    },
    25_000,
  );
  const nextVault: SocialVaultSnapshot = {
    ...vaultBefore,
    [targetPlatform]: {
      ...vaultBefore[targetPlatform],
      clientId: clientId.trim() || res[targetPlatform]?.clientId || vaultBefore[targetPlatform].clientId,
      clientSecret:
        clientSecret.trim() ||
        res[targetPlatform]?.clientSecret ||
        vaultBefore[targetPlatform].clientSecret,
      accessToken: res[targetPlatform]?.accessToken || accessToken.trim(),
    },
  };
  const merged = mergeStatusWithVault(res, nextVault);
  await persistVaultSnapshot(extractVaultFromStatus(merged, nextVault));
  return merged;
}

export async function refreshYouTubeSession(
  targetPlatform: 'youtube' | 'youtube_shorts' = 'youtube',
): Promise<SocialAccountStatus> {
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();

  if (!bridge || typeof bridge.refreshYouTubeSession !== 'function') {
    const base = overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vaultBefore));
    const refreshed = await refreshYouTubeSessionWeb(targetPlatform, base);
    await persistVaultSnapshot(extractVaultFromStatus(refreshed, vaultBefore));
    return refreshed;
  }

  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => {
      b.refreshYouTubeSession?.(id, targetPlatform);
    },
    25_000,
  );
  const nextVault: SocialVaultSnapshot = {
    ...vaultBefore,
    [targetPlatform]: {
      ...vaultBefore[targetPlatform],
      accessToken: res[targetPlatform]?.accessToken || vaultBefore[targetPlatform].accessToken,
    },
  };
  const merged = mergeStatusWithVault(res, nextVault);
  await persistVaultSnapshot(extractVaultFromStatus(merged, nextVault));
  return merged;
}

export async function selectYouTubeAccount(
  channelId: string,
  targetPlatform: 'youtube' | 'youtube_shorts' = 'youtube',
): Promise<SocialAccountStatus> {
  const vault = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();
  if (!bridge || typeof bridge.selectYouTubeAccount !== 'function') {
    const base = mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vault);
    return selectYouTubeAccountWeb(channelId, targetPlatform, base);
  }
  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => b.selectYouTubeAccount?.(id, channelId, targetPlatform),
    8_000,
  );
  const merged = mergeStatusWithVault(res, vault);
  await persistVaultSnapshot(extractVaultFromStatus(merged, vault));
  return merged;
}

export async function disconnectYouTubeAccount(
  targetPlatform: 'youtube' | 'youtube_shorts' = 'youtube',
  channelId = '',
): Promise<SocialAccountStatus> {
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();
  if (!bridge || typeof bridge.disconnectYouTube !== 'function') {
    const base = mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vaultBefore);
    const updated = disconnectYouTubeAccountWeb(targetPlatform, channelId, base);
    const updatedVault: SocialVaultSnapshot = {
      ...vaultBefore,
      [targetPlatform]: {
        ...vaultBefore[targetPlatform],
        accessToken: updated[targetPlatform].connected
          ? updated[targetPlatform].accessToken || ''
          : '',
      },
    };
    await persistVaultSnapshot(updatedVault);
    return mergeStatusWithVault(updated, updatedVault);
  }
  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => b.disconnectYouTube?.(id, channelId, targetPlatform),
    8_000,
  );
  const updatedVault: SocialVaultSnapshot = {
    ...vaultBefore,
    [targetPlatform]: {
      ...vaultBefore[targetPlatform],
      accessToken: res[targetPlatform]?.accessToken ?? '',
    },
  };
  await persistVaultSnapshot(updatedVault);
  return mergeStatusWithVault(res, updatedVault);
}

export async function connectFacebookAccount(
  accessToken: string,
  pageId = '',
): Promise<SocialAccountStatus> {
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();

  if (!bridge || typeof bridge.connectFacebookAccount !== 'function') {
    const base = overlayWebSocialState(mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vaultBefore));
    const webStatus = await connectFacebookAccountWeb({
      accessToken,
      pageId,
      baseStatus: base,
    });
    await persistVaultSnapshot(extractVaultFromStatus(webStatus, vaultBefore));
    return webStatus;
  }

  const nextVault: SocialVaultSnapshot = {
    ...vaultBefore,
    facebook: {
      ...vaultBefore.facebook,
      pageId: pageId.trim() || vaultBefore.facebook.pageId,
      accessToken: accessToken.trim() || vaultBefore.facebook.accessToken,
    },
  };
  await persistVaultSnapshot(nextVault);

  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => {
      b.connectFacebookAccount?.(id, accessToken, pageId);
    },
    25_000,
  );
  const merged = mergeStatusWithVault(res, nextVault);
  await persistVaultSnapshot(extractVaultFromStatus(merged, nextVault));
  return merged;
}

export async function selectFacebookPage(pageId: string): Promise<SocialAccountStatus> {
  const vault = await loadVaultFromAllLocalLayers();
  const bridge = getBridge();
  if (!bridge || typeof bridge.selectFacebookPage !== 'function') {
    const base = mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, vault);
    return selectFacebookPageWeb(pageId, base);
  }
  const res = await callNativeAsync<SocialAccountStatus>(
    (b, id) => b.selectFacebookPage?.(id, pageId),
    8_000,
  );
  const merged = mergeStatusWithVault(res, vault);
  await persistVaultSnapshot(extractVaultFromStatus(merged, vault));
  return merged;
}

export async function disconnectFacebookAccount(): Promise<SocialAccountStatus> {
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const updatedVault: SocialVaultSnapshot = {
    ...vaultBefore,
    facebook: {
      ...vaultBefore.facebook,
      pageId: '',
      accessToken: '',
    },
  };
  await persistVaultSnapshot(updatedVault);

  const bridge = getBridge();
  if (!bridge || typeof bridge.disconnectFacebook !== 'function') {
    const base = mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, updatedVault);
    return disconnectFacebookAccountWeb(base);
  }
  const res = await callNativeAsync<SocialAccountStatus>((b, id) => b.disconnectFacebook?.(id), 8_000);
  return mergeStatusWithVault(res, updatedVault);
}

export async function saveSocialPlatformLink(
  platform: SocialPlatformId,
  rawLink: string,
  currentStatus?: SocialAccountStatus,
): Promise<SocialAccountStatus> {
  const normalized = normalizeSocialLink(platform, rawLink);
  const vaultBefore = await loadVaultFromAllLocalLayers();
  const updatedVault: SocialVaultSnapshot = {
    ...vaultBefore,
    [platform]: {
      ...vaultBefore[platform],
      savedLink: normalized,
    },
  };
  await persistVaultSnapshot(updatedVault);

  const bridge = getBridge();
  if (bridge && typeof bridge.savePlatformLink === 'function') {
    const res = await callNativeAsync<SocialAccountStatus>(
      (b, id) => b.savePlatformLink?.(id, platform, normalized),
      8_000,
    );
    return mergeStatusWithVault(res, updatedVault);
  }

  const base = currentStatus ?? mergeStatusWithVault(DEFAULT_SOCIAL_STATUS, updatedVault);
  if (platform === 'facebook') {
    return { ...base, facebook: { ...base.facebook, savedLink: normalized } };
  }
  return {
    ...base,
    [platform]: { ...base[platform], savedLink: normalized },
  };
}

export interface SocialUploadMetadata {
  title: string;
  description: string;
  tags?: string;
  privacyStatus?: 'public' | 'unlisted' | 'private';
  publishAt?: string;
  categoryId?: string;
  madeForKids?: boolean;
  containsSyntheticMedia?: boolean;
  facebookMode?: 'feed' | 'reels';
  thumbnailBase64?: string;
  thumbnailMimeType?: string;
}

export interface SocialUploadResult {
  platform: SocialPlatformId;
  videoId: string;
  url: string;
  title: string;
  thumbnailUploaded?: boolean;
  thumbnailWarning?: string;
}

export async function uploadVideoToSocialPlatform(params: {
  blob: Blob;
  fileName: string;
  platform: SocialPlatformId;
  metadata: SocialUploadMetadata;
  onProgress?: (percent: number, label: string) => void;
}): Promise<SocialUploadResult> {
  const bridge = getBridge();
  if (
    !bridge ||
    typeof bridge.beginFileTransfer !== 'function' ||
    typeof bridge.appendFileChunk !== 'function' ||
    typeof bridge.finishUploadSocial !== 'function'
  ) {
    const vault = await loadVaultFromAllLocalLayers();
    const fallbackYtToken =
      params.platform === 'youtube_shorts'
        ? vault.youtube_shorts.accessToken
        : vault.youtube.accessToken;
    return uploadVideoToSocialPlatformWeb({
      ...params,
      fallbackYtToken,
      fallbackFbPageId: vault.facebook.pageId,
      fallbackFbToken: vault.facebook.accessToken,
    });
  }

  ensureUploadProgressInstalled();
  const transferId = createId('soc');
  const cleanMime = normalizeFileMimeType(params.blob.type, params.fileName);

  if (params.onProgress) {
    uploadProgressListeners.set(transferId, params.onProgress);
  }
  bridge.beginFileTransfer(transferId, params.fileName);

  try {
    const total = Math.max(1, params.blob.size);
    for (let offset = 0; offset < params.blob.size; offset += TRANSFER_CHUNK_BYTES) {
      const slice = params.blob.slice(offset, Math.min(offset + TRANSFER_CHUNK_BYTES, params.blob.size));
      const chunkB64 = await blobToBase64(slice);
      if (chunkB64) {
        bridge.appendFileChunk(transferId, chunkB64);
      }
      const prepPct = Math.min(5, Math.round(((offset + slice.size) / total) * 5));
      params.onProgress?.(prepPct, 'Menyiapkan video untuk diupload...');
    }

    return await callNativeAsync<SocialUploadResult>(
      (b, callbackId) => {
        b.finishUploadSocial?.(
          callbackId,
          transferId,
          params.fileName,
          cleanMime,
          params.platform,
          JSON.stringify(params.metadata),
        );
      },
      300_000,
    );
  } catch (err) {
    bridge.abortFileTransfer?.(transferId);
    throw err;
  } finally {
    uploadProgressListeners.delete(transferId);
  }
}

export async function shareVideoToSocialApp(params: {
  blob: Blob;
  fileName: string;
  platform: SocialPlatformId;
  title: string;
  description: string;
}): Promise<boolean> {
  const bridge = getBridge();
  const cleanMime = normalizeFileMimeType(params.blob.type, params.fileName);

  if (
    bridge &&
    typeof bridge.beginFileTransfer === 'function' &&
    typeof bridge.appendFileChunk === 'function' &&
    typeof bridge.finishShareSocialApp === 'function'
  ) {
    const transferId = createId('shr');
    bridge.beginFileTransfer(transferId, params.fileName);
    try {
      for (let offset = 0; offset < params.blob.size; offset += TRANSFER_CHUNK_BYTES) {
        const slice = params.blob.slice(offset, Math.min(offset + TRANSFER_CHUNK_BYTES, params.blob.size));
        const chunkB64 = await blobToBase64(slice);
        if (chunkB64) {
          bridge.appendFileChunk(transferId, chunkB64);
        }
      }
      await callNativeAsync(
        (b, callbackId) => {
          b.finishShareSocialApp?.(
            callbackId,
            transferId,
            params.fileName,
            cleanMime,
            params.platform,
            params.title,
            params.description,
          );
        },
        120_000,
      );
      return true;
    } catch (err) {
      bridge.abortFileTransfer?.(transferId);
      throw err;
    }
  }

  // Desktop laptop fallback: try Web Share API; otherwise trigger download + open platform upload page
  try {
    const shared = await shareBlobNative(params.blob, params.fileName);
    if (shared) return true;
  } catch {
    // Fall through to desktop download + open upload page
  }
  const url = URL.createObjectURL(params.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = params.fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);

  openExternalUrl(getPlatformUploadPageUrl(params.platform));
  return true;
}

