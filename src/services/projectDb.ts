import type { AspectRatio, MediaBlobRecord, SceneItem, StudioProject } from '../types/studio';
import { base64ToBlob, blobToBase64, createId } from '../utils/format';
import { createDefaultSceneMotionFields, normalizeSceneDefaults } from '../utils/motionMath';
import { DEFAULT_SUBTITLE_STYLE } from '../utils/subtitleLayout';

const DB_NAME = 'kisahlayar_studio_db';
const DB_VERSION = 2;
const STORE_PROJECTS = 'projects';
const STORE_BLOBS = 'mediaBlobs';
const STORE_STATE = 'appState';
const STORE_GENERATED_VIDEOS = 'generatedVideos';

export interface PersistedGeneratedVideoRecord {
  id: string;
  projectId: string;
  kind: 'full' | 'scene';
  aspectRatio?: AspectRatio;
  sceneNumber?: number;
  isActiveFull?: boolean;
  fileName: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  blob: Blob;
  sizeBytes: number;
  durationSec: number;
  createdAt: number;
}

let persistenceRequested = false;
function requestPersistentStorageIfSupported() {
  if (persistenceRequested) return;
  persistenceRequested = true;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore in non-browser/test environments
  }
}

interface AppStateEntry {
  key: string;
  value: string;
}

export interface ProjectBackupPayload {
  format: 'kisahlayar_project_backup_v1';
  exportedAt: number;
  project: StudioProject;
  blobs: Array<{
    id: string;
    kind: MediaBlobRecord['kind'];
    mimeType: string;
    name: string;
    size: number;
    base64: string;
  }>;
}

function openDatabase(): Promise<IDBDatabase> {
  requestPersistentStorageIfSupported();
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const blobStore = db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
        blobStore.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_GENERATED_VIDEOS)) {
        const videoStore = db.createObjectStore(STORE_GENERATED_VIDEOS, { keyPath: 'id' });
        videoStore.createIndex('projectId', 'projectId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Gagal membuka database IndexedDB.'));
  });
}

function runTx<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (stores: Record<string, IDBObjectStore>) => Promise<T> | IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        const stores: Record<string, IDBObjectStore> = {};
        for (const name of storeNames) {
          stores[name] = tx.objectStore(name);
        }

        let resultValue: T;
        let hasResult = false;

        tx.oncomplete = () => {
          db.close();
          if (hasResult) {
            resolve(resultValue);
          }
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Transaksi IndexedDB gagal.'));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('Transaksi IndexedDB dibatalkan.'));
        };

        try {
          const out = executor(stores);
          if (out instanceof IDBRequest) {
            out.onsuccess = () => {
              resultValue = out.result;
              hasResult = true;
            };
          } else {
            out
              .then((val) => {
                resultValue = val;
                hasResult = true;
              })
              .catch((err) => {
                tx.abort();
                reject(err);
              });
          }
        } catch (err) {
          tx.abort();
          reject(err);
        }
      }),
  );
}

export function createEmptyProject(name = 'Proyek Kisah Baru'): StudioProject {
  const now = Date.now();
  const initialScene: SceneItem = {
    id: createId('scene'),
    order: 0,
    narrationText: '',
    subtitleText: '',
    imageBlobId: null,
    imageName: null,
    imageScale: 1,
    imageOffsetX: 0,
    imageOffsetY: 0,
    imageFit: 'cover',
    ...createDefaultSceneMotionFields(1),
    audioBlobId: null,
    audioName: null,
    audioDurationSec: null,
    audioVolume: 1,
    durationSec: 4,
    transition: 'fade',
    transitionDurationSec: 0.6,
  };

  return {
    id: createId('proj'),
    name,
    createdAt: now,
    updatedAt: now,
    rawStory: '',
    aiPrompt: '',
    aiStylePreset: 'Otomatis',
    splitConfig: {
      mode: 'paragraph',
      maxChars: 160,
    },
    aspectRatio: '16:9',
    autoSubtitleEnabled: true,
    backgroundMusicMood: 'sedih',
    backgroundMusicVolume: 0.22,
    backgroundMusicBlobId: null,
    backgroundMusicName: null,
    collageBlobId: null,
    collageFileName: null,
    collageWidth: null,
    collageHeight: null,
    collageCropMode: 'auto',
    collageSensitivity: 60,
    collageGrid: {
      rows: 2,
      cols: 2,
      outerMarginPx: 0,
      gapPx: 0,
    },
    collageCutRects: [],
    cutPanels: [],
    scenes: [initialScene],
    customVoices: [],
    defaultSubtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
    voicePreference: {
      selectedPresetId: 'id_narator_pria',
      customVoiceId: null,
      voiceURI: null,
      voiceName: 'Bima • Narator Cerita',
      voiceLang: 'id-ID',
      rate: 0.96,
      pitch: 0.85,
    },
  };
}

export async function saveProjectToDb(
  project: StudioProject,
  options?: { preserveUpdatedAt?: boolean },
): Promise<StudioProject> {
  const updated: StudioProject = {
    ...project,
    updatedAt: options?.preserveUpdatedAt ? project.updatedAt : Date.now(),
  };
  await runTx([STORE_PROJECTS], 'readwrite', (stores) => stores[STORE_PROJECTS].put(updated));
  return updated;
}

export async function loadProjectFromDb(projectId: string): Promise<StudioProject | null> {
  const found = await runTx<StudioProject | undefined>([STORE_PROJECTS], 'readonly', (stores) =>
    stores[STORE_PROJECTS].get(projectId),
  );
  if (!found) return null;
  return {
    ...found,
    scenes: (found.scenes ?? []).map((sc, idx) => normalizeSceneDefaults(sc, idx)),
  };
}

export async function listProjectsFromDb(): Promise<StudioProject[]> {
  const list = await runTx<StudioProject[]>([STORE_PROJECTS], 'readonly', (stores) =>
    stores[STORE_PROJECTS].getAll(),
  );
  return (list ?? [])
    .map((proj) => ({
      ...proj,
      scenes: (proj.scenes ?? []).map((sc, idx) => normalizeSceneDefaults(sc, idx)),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getActiveProjectIdFromDb(): Promise<string | null> {
  const entry = await runTx<AppStateEntry | undefined>([STORE_STATE], 'readonly', (stores) =>
    stores[STORE_STATE].get('activeProjectId'),
  );
  return entry?.value ?? null;
}

export async function setActiveProjectIdInDb(projectId: string): Promise<void> {
  await runTx([STORE_STATE], 'readwrite', (stores) =>
    stores[STORE_STATE].put({ key: 'activeProjectId', value: projectId }),
  );
}

const SOCIAL_VAULT_STATE_KEY = 'socialVault_v1';

export async function loadSocialVaultFromDb(): Promise<string | null> {
  const entry = await runTx<AppStateEntry | undefined>([STORE_STATE], 'readonly', (stores) =>
    stores[STORE_STATE].get(SOCIAL_VAULT_STATE_KEY),
  );
  return entry?.value ?? null;
}

export async function saveSocialVaultToDb(vaultJson: string): Promise<void> {
  await runTx([STORE_STATE], 'readwrite', (stores) =>
    stores[STORE_STATE].put({ key: SOCIAL_VAULT_STATE_KEY, value: vaultJson }),
  );
}

export async function saveMediaBlobToDb(record: MediaBlobRecord): Promise<void> {
  await runTx([STORE_BLOBS], 'readwrite', (stores) => stores[STORE_BLOBS].put(record));
}

export async function getMediaBlobFromDb(blobId: string): Promise<MediaBlobRecord | null> {
  const found = await runTx<MediaBlobRecord | undefined>([STORE_BLOBS], 'readonly', (stores) =>
    stores[STORE_BLOBS].get(blobId),
  );
  return found ?? null;
}

export async function listProjectBlobsFromDb(projectId: string): Promise<MediaBlobRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_BLOBS], 'readonly');
    const store = tx.objectStore(STORE_BLOBS);
    const index = store.index('projectId');
    const req = index.getAll(projectId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as MediaBlobRecord[]) ?? []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Gagal membaca aset media proyek.'));
    };
  });
}

export async function deleteMediaBlobFromDb(blobId: string): Promise<void> {
  await runTx([STORE_BLOBS], 'readwrite', (stores) => stores[STORE_BLOBS].delete(blobId));
}

export function makeFullVideoStorageId(projectId: string, aspectRatio: AspectRatio): string {
  return `${projectId}::full::${aspectRatio}`;
}

export function makeSceneVideoStorageId(projectId: string, sceneNumber: number): string {
  return `${projectId}::scene::${sceneNumber}`;
}

export async function saveGeneratedVideoToDb(
  record: PersistedGeneratedVideoRecord,
): Promise<void> {
  await runTx([STORE_GENERATED_VIDEOS], 'readwrite', (stores) =>
    stores[STORE_GENERATED_VIDEOS].put(record),
  );
}

export async function listGeneratedVideosFromDb(
  projectId: string,
): Promise<PersistedGeneratedVideoRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_GENERATED_VIDEOS], 'readonly');
    const store = tx.objectStore(STORE_GENERATED_VIDEOS);
    const index = store.index('projectId');
    const req = index.getAll(projectId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as PersistedGeneratedVideoRecord[]) ?? []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Gagal membaca daftar video galeri tersimpan.'));
    };
  });
}

export async function deleteGeneratedVideoFromDb(id: string): Promise<void> {
  await runTx([STORE_GENERATED_VIDEOS], 'readwrite', (stores) =>
    stores[STORE_GENERATED_VIDEOS].delete(id),
  );
}

export async function deleteProjectFromDb(projectId: string): Promise<void> {
  const [blobs, generatedVideos] = await Promise.all([
    listProjectBlobsFromDb(projectId),
    listGeneratedVideosFromDb(projectId),
  ]);
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORE_PROJECTS, STORE_BLOBS, STORE_GENERATED_VIDEOS],
      'readwrite',
    );
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    const blobStore = tx.objectStore(STORE_BLOBS);
    for (const blob of blobs) {
      blobStore.delete(blob.id);
    }
    const videoStore = tx.objectStore(STORE_GENERATED_VIDEOS);
    for (const vid of generatedVideos) {
      videoStore.delete(vid.id);
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Gagal menghapus proyek.'));
    };
  });
}

export async function duplicateProjectInDb(
  sourceProjectId: string,
  newName?: string,
): Promise<StudioProject> {
  const source = await loadProjectFromDb(sourceProjectId);
  if (!source) {
    throw new Error('Proyek sumber tidak ditemukan.');
  }
  const sourceBlobs = await listProjectBlobsFromDb(sourceProjectId);
  const newProjectId = createId('proj');
  const blobIdMap = new Map<string, string>();

  for (const b of sourceBlobs) {
    const clonedId = createId('blob');
    blobIdMap.set(b.id, clonedId);
    await saveMediaBlobToDb({
      ...b,
      id: clonedId,
      projectId: newProjectId,
      createdAt: Date.now(),
    });
  }

  const sceneIdMap = new Map<string, string>();
  const clonedScenes: SceneItem[] = source.scenes.map((scene) => {
    const newSceneId = createId('scene');
    sceneIdMap.set(scene.id, newSceneId);
    return {
      ...scene,
      id: newSceneId,
      imageBlobId: scene.imageBlobId ? (blobIdMap.get(scene.imageBlobId) ?? null) : null,
      audioBlobId: scene.audioBlobId ? (blobIdMap.get(scene.audioBlobId) ?? null) : null,
    };
  });

  const clonedPanels = source.cutPanels.map((panel) => ({
    ...panel,
    id: createId('panel'),
    blobId: blobIdMap.get(panel.blobId) ?? panel.blobId,
    assignedSceneId: panel.assignedSceneId ? (sceneIdMap.get(panel.assignedSceneId) ?? null) : null,
  }));

  const clonedCustomVoices = (source.customVoices ?? []).map((cv) => ({
    ...cv,
    id: createId('cv'),
    blobId: blobIdMap.get(cv.blobId) ?? cv.blobId,
  }));

  const now = Date.now();
  const duplicated: StudioProject = {
    ...source,
    id: newProjectId,
    name: newName?.trim() || `${source.name} (Salinan)`,
    createdAt: now,
    updatedAt: now,
    collageBlobId: source.collageBlobId ? (blobIdMap.get(source.collageBlobId) ?? null) : null,
    backgroundMusicBlobId: source.backgroundMusicBlobId
      ? (blobIdMap.get(source.backgroundMusicBlobId) ?? null)
      : null,
    cutPanels: clonedPanels,
    scenes: clonedScenes,
    customVoices: clonedCustomVoices,
  };

  await saveProjectToDb(duplicated);
  return duplicated;
}

export async function exportProjectBackupJson(projectId: string): Promise<Blob> {
  const project = await loadProjectFromDb(projectId);
  if (!project) {
    throw new Error('Proyek tidak ditemukan untuk dicadangkan.');
  }
  const blobs = await listProjectBlobsFromDb(projectId);
  const serializedBlobs = await Promise.all(
    blobs.map(async (item) => ({
      id: item.id,
      kind: item.kind,
      mimeType: item.mimeType,
      name: item.name,
      size: item.size,
      base64: await blobToBase64(item.blob),
    })),
  );

  const payload: ProjectBackupPayload = {
    format: 'kisahlayar_project_backup_v1',
    exportedAt: Date.now(),
    project,
    blobs: serializedBlobs,
  };

  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}

export async function importProjectBackupJson(file: File): Promise<StudioProject> {
  const rawText = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('File cadangan bukan format JSON yang valid.');
  }

  const candidate = parsed as Partial<ProjectBackupPayload>;
  if (candidate?.format !== 'kisahlayar_project_backup_v1' || !candidate.project) {
    throw new Error('Format cadangan tidak dikenali sebagai proyek KisahLayar Studio.');
  }

  const newProjectId = createId('proj');
  const blobIdMap = new Map<string, string>();

  for (const b of candidate.blobs ?? []) {
    const newBlobId = createId('blob');
    blobIdMap.set(b.id, newBlobId);
    const decoded = base64ToBlob(b.base64, b.mimeType || 'application/octet-stream');
    await saveMediaBlobToDb({
      id: newBlobId,
      projectId: newProjectId,
      kind: b.kind,
      mimeType: b.mimeType,
      name: b.name,
      size: decoded.size,
      blob: decoded,
      createdAt: Date.now(),
    });
  }

  const src = candidate.project;
  const sceneIdMap = new Map<string, string>();
  const scenes: SceneItem[] = (src.scenes ?? []).map((scene, idx) => {
    const newSceneId = createId('scene');
    sceneIdMap.set(scene.id, newSceneId);
    return normalizeSceneDefaults(
      {
        ...scene,
        id: newSceneId,
        order: idx,
        imageBlobId: scene.imageBlobId ? (blobIdMap.get(scene.imageBlobId) ?? null) : null,
        audioBlobId: scene.audioBlobId ? (blobIdMap.get(scene.audioBlobId) ?? null) : null,
      },
      idx,
    );
  });

  const cutPanels = (src.cutPanels ?? []).map((panel, idx) => ({
    ...panel,
    id: createId('panel'),
    order: idx,
    blobId: blobIdMap.get(panel.blobId) ?? panel.blobId,
    assignedSceneId: panel.assignedSceneId ? (sceneIdMap.get(panel.assignedSceneId) ?? null) : null,
  }));

  const importedCustomVoices = (src.customVoices ?? []).map((cv) => ({
    ...cv,
    id: createId('cv'),
    blobId: blobIdMap.get(cv.blobId) ?? cv.blobId,
  }));

  const now = Date.now();
  const imported: StudioProject = {
    ...src,
    id: newProjectId,
    name: `${src.name} (Impor)`,
    createdAt: now,
    updatedAt: now,
    collageBlobId: src.collageBlobId ? (blobIdMap.get(src.collageBlobId) ?? null) : null,
    backgroundMusicBlobId: src.backgroundMusicBlobId
      ? (blobIdMap.get(src.backgroundMusicBlobId) ?? null)
      : null,
    cutPanels,
    scenes,
    customVoices: importedCustomVoices,
  };

  await saveProjectToDb(imported);
  return imported;
}
