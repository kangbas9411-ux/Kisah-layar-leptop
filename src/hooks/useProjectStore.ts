import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SceneItem, StudioProject } from '../types/studio';
import {
  createEmptyProject,
  deleteProjectFromDb,
  duplicateProjectInDb,
  exportProjectBackupJson,
  getActiveProjectIdFromDb,
  importProjectBackupJson,
  listProjectBlobsFromDb,
  listProjectsFromDb,
  loadProjectFromDb,
  saveProjectToDb,
  setActiveProjectIdInDb,
} from '../services/projectDb';
import { getDeviceMemoryWarning } from '../utils/format';

export interface UseProjectStoreCloudHooks {
  onProjectSaved?: (project: StudioProject, immediate?: boolean) => void;
  onProjectDeleted?: (projectId: string) => void;
}

export function useProjectStore(
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void,
  cloudHooks?: UseProjectStoreCloudHooks,
) {
  const [project, setProject] = useState<StudioProject | null>(null);
  const [projectsList, setProjectsList] = useState<StudioProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [totalMediaBytes, setTotalMediaBytes] = useState(0);

  const saveTimerRef = useRef<number | null>(null);
  const latestProjectRef = useRef<StudioProject | null>(null);
  const cloudHooksRef = useRef<UseProjectStoreCloudHooks | undefined>(cloudHooks);
  cloudHooksRef.current = cloudHooks;

  const refreshMediaBytes = useCallback(async (projectId: string) => {
    try {
      const blobs = await listProjectBlobsFromDb(projectId);
      const sum = blobs.reduce((acc, b) => acc + (b.size || 0), 0);
      setTotalMediaBytes(sum);
    } catch {
      setTotalMediaBytes(0);
    }
  }, []);

  const refreshProjectsList = useCallback(async () => {
    const list = await listProjectsFromDb();
    setProjectsList(list);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const list = await listProjectsFromDb();
        const activeId = await getActiveProjectIdFromDb();
        let active: StudioProject | null = null;

        if (activeId) {
          active = await loadProjectFromDb(activeId);
        }
        if (!active && list.length > 0) {
          active = list[0];
        }
        if (!active) {
          active = createEmptyProject('Kisah Pertamaku');
          await saveProjectToDb(active);
        }

        await setActiveProjectIdInDb(active.id);
        const refreshed = await listProjectsFromDb();

        if (!cancelled) {
          latestProjectRef.current = active;
          setProject(active);
          setProjectsList(refreshed);
          setLastSavedAt(active.updatedAt);
          await refreshMediaBytes(active.id);
        }
      } catch (err) {
        if (!cancelled) {
          onNotify(
            'error',
            'Gagal memuat proyek dari IndexedDB',
            err instanceof Error ? err.message : undefined,
          );
          const fallback = createEmptyProject('Proyek Darurat');
          latestProjectRef.current = fallback;
          setProject(fallback);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    init();
    return () => {
      cancelled = true;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [onNotify, refreshMediaBytes]);

  const persistNow = useCallback(
    async (targetProject?: StudioProject, showFeedback = false) => {
      const toSave = targetProject ?? latestProjectRef.current;
      if (!toSave) return;
      setSaving(true);
      try {
        const saved = await saveProjectToDb(toSave);
        await setActiveProjectIdInDb(saved.id);
        setLastSavedAt(saved.updatedAt);
        await refreshProjectsList();
        await refreshMediaBytes(saved.id);
        cloudHooksRef.current?.onProjectSaved?.(saved, showFeedback);
        if (showFeedback) {
          onNotify('success', 'Proyek berhasil disimpan', `"${saved.name}" tersimpan aman di IndexedDB.`);
        }
      } catch (err) {
        onNotify(
          'error',
          'Gagal menyimpan proyek',
          err instanceof Error ? err.message : 'Periksa ruang penyimpanan browser.',
        );
      } finally {
        setSaving(false);
      }
    },
    [onNotify, refreshMediaBytes, refreshProjectsList],
  );

  const updateProject = useCallback(
    (updater: (prev: StudioProject) => StudioProject, immediate = false) => {
      setProject((prev) => {
        if (!prev) return prev;
        const next = {
          ...updater(prev),
          updatedAt: Date.now(),
        };
        latestProjectRef.current = next;

        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
        }
        if (immediate) {
          void persistNow(next, false);
        } else {
          saveTimerRef.current = window.setTimeout(() => {
            void persistNow(latestProjectRef.current ?? next, false);
          }, 450);
        }
        return next;
      });
    },
    [persistNow],
  );

  const updateScene = useCallback(
    (sceneId: string, updater: (scene: SceneItem) => SceneItem, immediate = false) => {
      updateProject(
        (prev) => ({
          ...prev,
          scenes: prev.scenes.map((sc) => (sc.id === sceneId ? updater(sc) : sc)),
        }),
        immediate,
      );
    },
    [updateProject],
  );

  const createNewProject = useCallback(
    async (name: string) => {
      const created = createEmptyProject(name.trim() || 'Proyek Baru');
      await saveProjectToDb(created);
      await setActiveProjectIdInDb(created.id);
      latestProjectRef.current = created;
      setProject(created);
      setLastSavedAt(created.updatedAt);
      await refreshProjectsList();
      await refreshMediaBytes(created.id);
      cloudHooksRef.current?.onProjectSaved?.(created, true);
      onNotify('success', 'Proyek baru dibuat', `"${created.name}" siap diedit.`);
    },
    [onNotify, refreshMediaBytes, refreshProjectsList],
  );

  const switchProject = useCallback(
    async (projectId: string) => {
      if (latestProjectRef.current) {
        await saveProjectToDb(latestProjectRef.current);
      }
      const loaded = await loadProjectFromDb(projectId);
      if (!loaded) {
        onNotify('error', 'Proyek tidak ditemukan');
        return;
      }
      await setActiveProjectIdInDb(loaded.id);
      latestProjectRef.current = loaded;
      setProject(loaded);
      setLastSavedAt(loaded.updatedAt);
      await refreshProjectsList();
      await refreshMediaBytes(loaded.id);
      onNotify('info', 'Proyek dimuat', `"${loaded.name}" aktif.`);
    },
    [onNotify, refreshMediaBytes, refreshProjectsList],
  );

  const duplicateProject = useCallback(
    async (projectId: string) => {
      if (latestProjectRef.current?.id === projectId) {
        await saveProjectToDb(latestProjectRef.current);
      }
      const dup = await duplicateProjectInDb(projectId);
      await setActiveProjectIdInDb(dup.id);
      latestProjectRef.current = dup;
      setProject(dup);
      setLastSavedAt(dup.updatedAt);
      await refreshProjectsList();
      await refreshMediaBytes(dup.id);
      cloudHooksRef.current?.onProjectSaved?.(dup, true);
      onNotify('success', 'Proyek diduplikasi', `"${dup.name}" berhasil dibuat.`);
    },
    [onNotify, refreshMediaBytes, refreshProjectsList],
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      await deleteProjectFromDb(projectId);
      let remaining = await listProjectsFromDb();
      if (remaining.length === 0) {
        const fresh = createEmptyProject('Kisah Pertamaku');
        await saveProjectToDb(fresh);
        remaining = [fresh];
      }
      const nextActive =
        latestProjectRef.current?.id === projectId
          ? remaining[0]
          : (latestProjectRef.current ?? remaining[0]);

      await setActiveProjectIdInDb(nextActive.id);
      latestProjectRef.current = nextActive;
      setProject(nextActive);
      setProjectsList(remaining);
      setLastSavedAt(nextActive.updatedAt);
      await refreshMediaBytes(nextActive.id);
      cloudHooksRef.current?.onProjectDeleted?.(projectId);
      onNotify('success', 'Proyek dihapus permanen');
    },
    [onNotify, refreshMediaBytes],
  );

  const exportBackup = useCallback(
    async (projectId: string) => {
      if (latestProjectRef.current?.id === projectId) {
        await saveProjectToDb(latestProjectRef.current);
      }
      return exportProjectBackupJson(projectId);
    },
    [],
  );

  const importBackup = useCallback(
    async (file: File) => {
      const imported = await importProjectBackupJson(file);
      await setActiveProjectIdInDb(imported.id);
      latestProjectRef.current = imported;
      setProject(imported);
      setLastSavedAt(imported.updatedAt);
      await refreshProjectsList();
      await refreshMediaBytes(imported.id);
      cloudHooksRef.current?.onProjectSaved?.(imported, true);
      onNotify('success', 'Cadangan proyek diimpor', `"${imported.name}" berhasil dipulihkan.`);
    },
    [onNotify, refreshMediaBytes, refreshProjectsList],
  );

  const applyRemoteProjectsMerge = useCallback(
    async (remoteProjects: StudioProject[]) => {
      const localList = await listProjectsFromDb();
      const localMap = new Map<string, StudioProject>();
      for (const lp of localList) localMap.set(lp.id, lp);

      let activeUpdatedFromRemote: StudioProject | null = null;
      let changedCount = 0;

      for (const remote of remoteProjects) {
        const local = localMap.get(remote.id);
        if (!local || remote.updatedAt > local.updatedAt) {
          await saveProjectToDb(remote, { preserveUpdatedAt: true });
          changedCount += 1;
          if (latestProjectRef.current?.id === remote.id && (!local || remote.updatedAt > latestProjectRef.current.updatedAt)) {
            activeUpdatedFromRemote = remote;
          }
        }
      }

      if (changedCount > 0) {
        const refreshed = await listProjectsFromDb();
        setProjectsList(refreshed);
      }

      if (activeUpdatedFromRemote) {
        latestProjectRef.current = activeUpdatedFromRemote;
        setProject(activeUpdatedFromRemote);
        setLastSavedAt(activeUpdatedFromRemote.updatedAt);
        await refreshMediaBytes(activeUpdatedFromRemote.id);
        onNotify(
          'info',
          'Proyek diperbarui dari Cloud',
          `"${activeUpdatedFromRemote.name}" disinkronkan dari perangkat lain.`,
        );
      }
    },
    [onNotify, refreshMediaBytes],
  );

  const memoryWarning = useMemo(
    () => getDeviceMemoryWarning(totalMediaBytes),
    [totalMediaBytes],
  );

  return {
    project,
    projectsList,
    loading,
    saving,
    lastSavedAt,
    totalMediaBytes,
    memoryWarning,
    updateProject,
    updateScene,
    saveNow: () => persistNow(undefined, true),
    refreshMediaBytes,
    createNewProject,
    switchProject,
    duplicateProject,
    deleteProject,
    exportBackup,
    importBackup,
    applyRemoteProjectsMerge,
  };
}
