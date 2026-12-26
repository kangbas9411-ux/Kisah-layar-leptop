import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { getBlob, ref as storageRef, uploadBytes } from 'firebase/storage';
import type { User } from 'firebase/auth';
import type { MediaBlobRecord, StudioProject } from '../types/studio';
import { normalizeSceneDefaults } from '../utils/motionMath';
import { DEFAULT_SUBTITLE_STYLE } from '../utils/subtitleLayout';
import { getFirebaseStorageClient, getFirestoreDb } from './firebaseClient';
import {
  getMediaBlobFromDb,
  listProjectBlobsFromDb,
  listProjectsFromDb,
  saveMediaBlobToDb,
  saveProjectToDb,
} from './projectDb';

export type CloudSyncState = 'local' | 'offline' | 'syncing' | 'synced' | 'error';

export type ConflictWinner = 'local' | 'remote' | 'equal';

export interface CloudSyncSummary {
  uploadedCount: number;
  downloadedCount: number;
  migratedCount: number;
  storageUploadedCount: number;
  storageDownloadedCount: number;
  storageWarning: string | null;
  syncedAt: number;
}

const ALLOWED_PROJECT_KEYS = [
  'userId',
  'name',
  'createdAt',
  'updatedAt',
  'rawStory',
  'aiPrompt',
  'aiStylePreset',
  'splitConfig',
  'aspectRatio',
  'autoSubtitleEnabled',
  'backgroundMusicMood',
  'backgroundMusicVolume',
  'backgroundMusicBlobId',
  'backgroundMusicName',
  'collageBlobId',
  'collageFileName',
  'collageWidth',
  'collageHeight',
  'collageCropMode',
  'collageBorderColorMode',
  'collageBorderHex',
  'collageStrictBorderOnly',
  'collageInsetPx',
  'collageSensitivity',
  'collageTargetCount',
  'collageGrid',
  'collageCutRects',
  'collageCategories',
  'cutPanels',
  'scenes',
  'customVoices',
  'defaultSubtitleStyle',
  'voicePreference',
] as const;

const ALLOWED_MEDIA_KINDS = new Set<MediaBlobRecord['kind']>([
  'collage',
  'panel',
  'scene_image',
  'scene_audio',
  'bg_music',
  'voice_sample',
]);

const MAX_STORAGE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB per file safety limit

function stripUndefinedDeep<T>(value: T): T {
  if (value === undefined) return value;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedDeep(v);
    }
  }
  return out as T;
}

function clampString(val: string | null | undefined, maxLen: number): string | null {
  if (val == null) return null;
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function isValidFirestoreId(id: string): boolean {
  return id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

/**
 * Simple multi-device conflict resolution: last-write-wins based on `updatedAt`.
 */
export function resolveProjectConflict(
  local: Pick<StudioProject, 'updatedAt'>,
  remote: Pick<StudioProject, 'updatedAt'>,
): ConflictWinner {
  const localTs = Number.isFinite(local.updatedAt) ? local.updatedAt : 0;
  const remoteTs = Number.isFinite(remote.updatedAt) ? remote.updatedAt : 0;
  if (localTs > remoteTs) return 'local';
  if (remoteTs > localTs) return 'remote';
  return 'equal';
}

export function getSyncStatusLabel(
  syncState: CloudSyncState,
  isSignedIn: boolean,
  pendingCount = 0,
): string {
  if (!isSignedIn) return 'Offline / Tersimpan Lokal';
  switch (syncState) {
    case 'syncing':
      return pendingCount > 0
        ? `Menyinkronkan (${pendingCount})...`
        : 'Menyinkronkan...';
    case 'synced':
      return 'Tersimpan di Cloud';
    case 'offline':
    case 'local':
      return 'Offline / Tersimpan Lokal';
    case 'error':
      return 'Tersimpan Lokal • Gagal Sinkron';
  }
}

/**
 * Strips any transient, sensitive (OAuth tokens/secrets), or `undefined` keys
 * so the payload matches `firestore.rules` `isValidCloudProject` 1:1.
 */
export function sanitizeProjectForCloud(
  userId: string,
  project: StudioProject,
): Record<string, unknown> {
  const safeName = (project.name?.trim() || 'Proyek Tanpa Judul').slice(0, 200);
  const safeAspectRatio =
    project.aspectRatio === '9:16' ||
    project.aspectRatio === '1:1' ||
    project.aspectRatio === '16:9'
      ? project.aspectRatio
      : '16:9';
  const safeCropMode =
    project.collageCropMode === 'grid' || project.collageCropMode === 'auto'
      ? project.collageCropMode
      : 'auto';

  const safeTargetCount =
    typeof project.collageTargetCount === 'number' && Number.isFinite(project.collageTargetCount)
      ? Math.max(1, Math.min(100, Math.round(project.collageTargetCount)))
      : null;

  const safeBgVolume =
    typeof project.backgroundMusicVolume === 'number' && Number.isFinite(project.backgroundMusicVolume)
      ? Math.max(0, Math.min(1, project.backgroundMusicVolume))
      : 0.22;

  const safeSensitivity =
    typeof project.collageSensitivity === 'number' && Number.isFinite(project.collageSensitivity)
      ? Math.max(0, Math.min(100, project.collageSensitivity))
      : 60;

  const rawPayload: Record<string, unknown> = {
    userId,
    name: safeName,
    createdAt: Math.max(0, Math.round(project.createdAt || Date.now())),
    updatedAt: Math.max(0, Math.round(project.updatedAt || Date.now())),
    rawStory: (project.rawStory ?? '').slice(0, 120_000),
    aiPrompt: clampString(project.aiPrompt ?? '', 4000),
    aiStylePreset: clampString(project.aiStylePreset ?? 'Otomatis', 100),
    splitConfig: stripUndefinedDeep(project.splitConfig ?? { mode: 'paragraph', maxChars: 160 }),
    aspectRatio: safeAspectRatio,
    autoSubtitleEnabled: project.autoSubtitleEnabled !== false,
    backgroundMusicMood: clampString(project.backgroundMusicMood ?? 'sedih', 40),
    backgroundMusicVolume: safeBgVolume,
    backgroundMusicBlobId: clampString(project.backgroundMusicBlobId ?? null, 128),
    backgroundMusicName: clampString(project.backgroundMusicName ?? null, 300),
    collageBlobId: clampString(project.collageBlobId ?? null, 128),
    collageFileName: clampString(project.collageFileName ?? null, 300),
    collageWidth:
      typeof project.collageWidth === 'number' && Number.isFinite(project.collageWidth)
        ? project.collageWidth
        : null,
    collageHeight:
      typeof project.collageHeight === 'number' && Number.isFinite(project.collageHeight)
        ? project.collageHeight
        : null,
    collageCropMode: safeCropMode,
    collageBorderColorMode:
      project.collageBorderColorMode === 'white' ||
      project.collageBorderColorMode === 'black' ||
      project.collageBorderColorMode === 'custom'
        ? project.collageBorderColorMode
        : 'auto',
    collageBorderHex: clampString(project.collageBorderHex ?? '#ffffff', 20),
    collageStrictBorderOnly: Boolean(project.collageStrictBorderOnly),
    collageInsetPx:
      typeof project.collageInsetPx === 'number' && Number.isFinite(project.collageInsetPx)
        ? Math.max(0, Math.min(40, Math.round(project.collageInsetPx)))
        : 0,
    collageSensitivity: safeSensitivity,
    collageTargetCount: safeTargetCount,
    collageGrid: stripUndefinedDeep(
      project.collageGrid ?? { rows: 2, cols: 2, outerMarginPx: 0, gapPx: 0 },
    ),
    collageCutRects: stripUndefinedDeep((project.collageCutRects ?? []).slice(0, 300)),
    collageCategories: stripUndefinedDeep((project.collageCategories ?? []).slice(0, 30)),
    cutPanels: stripUndefinedDeep((project.cutPanels ?? []).slice(0, 300)),
    scenes: stripUndefinedDeep((project.scenes ?? []).slice(0, 300)),
    customVoices: stripUndefinedDeep((project.customVoices ?? []).slice(0, 40)),
    defaultSubtitleStyle: stripUndefinedDeep(
      project.defaultSubtitleStyle ?? { ...DEFAULT_SUBTITLE_STYLE },
    ),
    voicePreference: stripUndefinedDeep(project.voicePreference ?? {
      voiceURI: null,
      voiceName: 'Bima • Narator Cerita',
      voiceLang: 'id-ID',
      rate: 0.96,
      pitch: 0.85,
    }),
  };

  // Strict allowlist pass ensures no accidental token/secret or `id` field leaks
  const allowedSet = new Set<string>(ALLOWED_PROJECT_KEYS);
  const filtered: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawPayload)) {
    if (allowedSet.has(key) && val !== undefined) {
      filtered[key] = val;
    }
  }
  return filtered;
}

function hydrateProjectFromCloudDoc(
  projectId: string,
  data: Record<string, unknown>,
): StudioProject {
  const rawScenes = Array.isArray(data.scenes) ? data.scenes : [];
  const scenes = rawScenes.map((sc, idx) =>
    normalizeSceneDefaults(sc as StudioProject['scenes'][number], idx),
  );
  const now = Date.now();
  return {
    id: projectId,
    name: typeof data.name === 'string' && data.name.trim() ? data.name : 'Proyek Cloud',
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : now,
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : now,
    rawStory: typeof data.rawStory === 'string' ? data.rawStory : '',
    aiPrompt: typeof data.aiPrompt === 'string' ? data.aiPrompt : '',
    aiStylePreset: typeof data.aiStylePreset === 'string' ? data.aiStylePreset : 'Otomatis',
    splitConfig: (data.splitConfig as StudioProject['splitConfig']) ?? {
      mode: 'paragraph',
      maxChars: 160,
    },
    aspectRatio:
      data.aspectRatio === '9:16' || data.aspectRatio === '1:1' || data.aspectRatio === '16:9'
        ? data.aspectRatio
        : '16:9',
    autoSubtitleEnabled: data.autoSubtitleEnabled !== false,
    backgroundMusicMood:
      (data.backgroundMusicMood as StudioProject['backgroundMusicMood']) ?? 'sedih',
    backgroundMusicVolume:
      typeof data.backgroundMusicVolume === 'number' ? data.backgroundMusicVolume : 0.22,
    backgroundMusicBlobId:
      typeof data.backgroundMusicBlobId === 'string' ? data.backgroundMusicBlobId : null,
    backgroundMusicName:
      typeof data.backgroundMusicName === 'string' ? data.backgroundMusicName : null,
    collageBlobId: typeof data.collageBlobId === 'string' ? data.collageBlobId : null,
    collageFileName: typeof data.collageFileName === 'string' ? data.collageFileName : null,
    collageWidth: typeof data.collageWidth === 'number' ? data.collageWidth : null,
    collageHeight: typeof data.collageHeight === 'number' ? data.collageHeight : null,
    collageCropMode: data.collageCropMode === 'grid' ? 'grid' : 'auto',
    collageBorderColorMode:
      data.collageBorderColorMode === 'white' ||
      data.collageBorderColorMode === 'black' ||
      data.collageBorderColorMode === 'custom'
        ? data.collageBorderColorMode
        : 'auto',
    collageBorderHex:
      typeof data.collageBorderHex === 'string' ? data.collageBorderHex : '#ffffff',
    collageStrictBorderOnly: Boolean(data.collageStrictBorderOnly),
    collageInsetPx:
      typeof data.collageInsetPx === 'number' ? data.collageInsetPx : 0,
    collageSensitivity:
      typeof data.collageSensitivity === 'number' ? data.collageSensitivity : 60,
    collageTargetCount:
      typeof data.collageTargetCount === 'number' ? data.collageTargetCount : undefined,
    collageGrid: (data.collageGrid as StudioProject['collageGrid']) ?? {
      rows: 2,
      cols: 2,
      outerMarginPx: 0,
      gapPx: 0,
    },
    collageCutRects: Array.isArray(data.collageCutRects)
      ? (data.collageCutRects as StudioProject['collageCutRects'])
      : [],
    collageCategories: Array.isArray(data.collageCategories)
      ? (data.collageCategories as StudioProject['collageCategories'])
      : [],
    cutPanels: Array.isArray(data.cutPanels)
      ? (data.cutPanels as StudioProject['cutPanels'])
      : [],
    scenes,
    customVoices: Array.isArray(data.customVoices)
      ? (data.customVoices as StudioProject['customVoices'])
      : [],
    defaultSubtitleStyle:
      (data.defaultSubtitleStyle as StudioProject['defaultSubtitleStyle']) ?? {
        ...DEFAULT_SUBTITLE_STYLE,
      },
    voicePreference: (data.voicePreference as StudioProject['voicePreference']) ?? {
      voiceURI: null,
      voiceName: 'Bima • Narator Cerita',
      voiceLang: 'id-ID',
      rate: 0.96,
      pitch: 0.85,
    },
  };
}

export async function syncUserProfileToCloud(user: User): Promise<void> {
  const db = getFirestoreDb();
  const userRef = doc(db, 'users', user.uid);
  const existingSnap = await getDoc(userRef);
  const baseFields: Record<string, unknown> = {
    displayName: (user.displayName?.trim() || user.email?.split('@')[0] || 'Pengguna').slice(
      0,
      120,
    ),
    email: user.email ? user.email.slice(0, 200) : null,
    photoUrl: user.photoURL ? user.photoURL.slice(0, 600) : null,
    serverUpdatedAt: serverTimestamp(),
  };

  if (existingSnap.exists()) {
    await updateDoc(userRef, baseFields);
  } else {
    await setDoc(userRef, {
      userId: user.uid,
      ...baseFields,
      serverCreatedAt: serverTimestamp(),
    });
  }
}

async function uploadProjectMediaBlobsToStorage(
  userId: string,
  projectId: string,
): Promise<{ uploaded: number; warning: string | null }> {
  const storage = getFirebaseStorageClient();
  if (!storage) {
    return {
      uploaded: 0,
      warning: 'Firebase Storage belum tersedia — media tetap tersimpan aman di lokal perangkat.',
    };
  }

  let blobs: MediaBlobRecord[] = [];
  try {
    blobs = await listProjectBlobsFromDb(projectId);
  } catch {
    return { uploaded: 0, warning: null };
  }

  if (blobs.length === 0) return { uploaded: 0, warning: null };

  const db = getFirestoreDb();
  let uploaded = 0;

  for (const media of blobs) {
    if (!isValidFirestoreId(media.id) || !ALLOWED_MEDIA_KINDS.has(media.kind)) continue;
    if (media.size > MAX_STORAGE_FILE_BYTES) continue;

    const mediaMetaRef = doc(db, 'users', userId, 'projects', projectId, 'media', media.id);
    try {
      const metaSnap = await getDoc(mediaMetaRef);
      if (metaSnap.exists()) {
        continue; // Already uploaded
      }
      const path = `users/${userId}/projects/${projectId}/media/${media.id}`;
      const fileRef = storageRef(storage, path);
      await uploadBytes(fileRef, media.blob, {
        contentType: media.mimeType || 'application/octet-stream',
      });
      await setDoc(mediaMetaRef, {
        userId,
        kind: media.kind,
        mimeType: (media.mimeType || 'application/octet-stream').slice(0, 120),
        name: (media.name || media.id).slice(0, 300),
        size: Math.max(0, Math.round(media.size || media.blob.size)),
        storagePath: path,
        serverCreatedAt: serverTimestamp(),
      });
      uploaded += 1;
    } catch {
      return {
        uploaded,
        warning:
          'Metadata proyek tersinkron ke Cloud. Media gambar/audio tetap lokal (aktifkan Firebase Storage di Console jika ingin sinkronisasi media lintas perangkat).',
      };
    }
  }

  return { uploaded, warning: null };
}

async function downloadMissingProjectMediaFromStorage(
  userId: string,
  projectId: string,
): Promise<{ downloaded: number; warning: string | null }> {
  const storage = getFirebaseStorageClient();
  if (!storage) {
    return { downloaded: 0, warning: null };
  }

  const db = getFirestoreDb();
  let downloaded = 0;

  try {
    const mediaCol = collection(db, 'users', userId, 'projects', projectId, 'media');
    const snap = await getDocs(mediaCol);
    for (const metaDoc of snap.docs) {
      const blobId = metaDoc.id;
      const existingLocal = await getMediaBlobFromDb(blobId);
      if (existingLocal) continue;

      const meta = metaDoc.data();
      const storagePath = typeof meta.storagePath === 'string' ? meta.storagePath : '';
      if (!storagePath.startsWith(`users/${userId}/projects/${projectId}/media/`)) continue;

      const downloadedBlob = await getBlob(storageRef(storage, storagePath));
      const kind = ALLOWED_MEDIA_KINDS.has(meta.kind as MediaBlobRecord['kind'])
        ? (meta.kind as MediaBlobRecord['kind'])
        : 'scene_image';
      await saveMediaBlobToDb({
        id: blobId,
        projectId,
        kind,
        mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : downloadedBlob.type,
        name: typeof meta.name === 'string' ? meta.name : blobId,
        size: downloadedBlob.size,
        blob: downloadedBlob,
        createdAt: Date.now(),
      });
      downloaded += 1;
    }
  } catch {
    return {
      downloaded,
      warning:
        'Sebagian media belum dapat diunduh dari Firebase Storage; file lokal yang sudah ada tetap aman.',
    };
  }

  return { downloaded, warning: null };
}

export async function uploadProjectToCloud(
  userId: string,
  project: StudioProject,
  options?: { syncMedia?: boolean },
): Promise<{ storageUploaded: number; storageWarning: string | null }> {
  if (!isValidFirestoreId(userId) || !isValidFirestoreId(project.id)) {
    throw new Error('ID pengguna atau proyek tidak valid untuk sinkronisasi cloud.');
  }

  const db = getFirestoreDb();
  const projRef = doc(db, 'users', userId, 'projects', project.id);
  const existingSnap = await getDoc(projRef);
  const sanitized = sanitizeProjectForCloud(userId, project);

  if (existingSnap.exists()) {
    const existingData = existingSnap.data();
    const updatePayload: Record<string, unknown> = {
      ...sanitized,
      serverUpdatedAt: serverTimestamp(),
    };
    // Keep immutable fields intact during partial/update writes
    delete updatePayload.userId;
    delete updatePayload.createdAt;
    delete updatePayload.serverCreatedAt;
    if (existingData.serverCreatedAt) {
      await updateDoc(projRef, updatePayload);
    } else {
      await setDoc(projRef, {
        ...sanitized,
        serverCreatedAt: serverTimestamp(),
        serverUpdatedAt: serverTimestamp(),
      });
    }
  } else {
    await setDoc(projRef, {
      ...sanitized,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp(),
    });
  }

  if (options?.syncMedia === false) {
    return { storageUploaded: 0, storageWarning: null };
  }

  const mediaRes = await uploadProjectMediaBlobsToStorage(userId, project.id);
  return {
    storageUploaded: mediaRes.uploaded,
    storageWarning: mediaRes.warning,
  };
}

export async function deleteProjectFromCloud(userId: string, projectId: string): Promise<void> {
  if (!isValidFirestoreId(userId) || !isValidFirestoreId(projectId)) return;
  const db = getFirestoreDb();
  const projRef = doc(db, 'users', userId, 'projects', projectId);
  await deleteDoc(projRef);
}

/**
 * Full bidirectional sync between local IndexedDB and Cloud Firestore:
 * - Migrates all local-only projects to Cloud on first login (NEVER deletes unsynced local data)
 * - Pulls remote-only projects into local IndexedDB
 * - Resolves conflicts with last-write-wins using `updatedAt`
 */
export async function pullAndSyncAllProjects(user: User): Promise<{
  summary: CloudSyncSummary;
  mergedProjects: StudioProject[];
}> {
  await syncUserProfileToCloud(user);

  const db = getFirestoreDb();
  const localProjects = await listProjectsFromDb();
  const remoteSnap = await getDocs(collection(db, 'users', user.uid, 'projects'));

  const localMap = new Map<string, StudioProject>();
  for (const p of localProjects) localMap.set(p.id, p);

  const remoteMap = new Map<string, StudioProject>();
  for (const d of remoteSnap.docs) {
    remoteMap.set(d.id, hydrateProjectFromCloudDoc(d.id, d.data()));
  }

  let uploadedCount = 0;
  let downloadedCount = 0;
  let migratedCount = 0;
  let storageUploadedCount = 0;
  let storageDownloadedCount = 0;
  let storageWarning: string | null = null;

  // 1. Local projects -> upload if missing in cloud (first-login migration) or newer locally
  for (const local of localProjects) {
    const remote = remoteMap.get(local.id);
    if (!remote) {
      const res = await uploadProjectToCloud(user.uid, local, { syncMedia: true });
      migratedCount += 1;
      uploadedCount += 1;
      storageUploadedCount += res.storageUploaded;
      if (res.storageWarning && !storageWarning) storageWarning = res.storageWarning;
    } else if (resolveProjectConflict(local, remote) === 'local') {
      const res = await uploadProjectToCloud(user.uid, local, { syncMedia: true });
      uploadedCount += 1;
      storageUploadedCount += res.storageUploaded;
      if (res.storageWarning && !storageWarning) storageWarning = res.storageWarning;
    }
  }

  // 2. Remote projects -> download if missing locally or newer remotely
  for (const remote of remoteMap.values()) {
    const local = localMap.get(remote.id);
    if (!local || resolveProjectConflict(local, remote) === 'remote') {
      // Preserve exact remote updatedAt in IndexedDB for accurate future conflict resolution
      await saveProjectToDb(remote, { preserveUpdatedAt: true });
      downloadedCount += 1;
      const mediaRes = await downloadMissingProjectMediaFromStorage(user.uid, remote.id);
      storageDownloadedCount += mediaRes.downloaded;
      if (mediaRes.warning && !storageWarning) storageWarning = mediaRes.warning;
    }
  }

  const mergedProjects = await listProjectsFromDb();
  return {
    mergedProjects,
    summary: {
      uploadedCount,
      downloadedCount,
      migratedCount,
      storageUploadedCount,
      storageDownloadedCount,
      storageWarning,
      syncedAt: Date.now(),
    },
  };
}

export function subscribeToCloudProjects(
  userId: string,
  onProjectsChange: (remoteProjects: StudioProject[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const db = getFirestoreDb();
  return onSnapshot(
    collection(db, 'users', userId, 'projects'),
    (snap) => {
      const list = snap.docs
        .map((d) => hydrateProjectFromCloudDoc(d.id, d.data()))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      onProjectsChange(list);
    },
    (error) => {
      onError(error instanceof Error ? error : new Error('Gagal menerima pembaruan cloud.'));
    },
  );
}
