import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import type { StudioProject, ToastLevel } from '../types/studio';
import {
  deleteProjectFromCloud,
  getSyncStatusLabel,
  pullAndSyncAllProjects,
  subscribeToCloudProjects,
  uploadProjectToCloud,
  type CloudSyncState,
  type CloudSyncSummary,
} from '../services/cloudSyncService';
import {
  createGoogleProvider,
  formatFirebaseAuthError,
  getFirebaseAuthClient,
} from '../services/firebaseClient';

export interface CloudAuthController {
  user: User | null;
  authLoading: boolean;
  authBusy: boolean;
  isOnline: boolean;
  syncState: CloudSyncState;
  syncStatusLabel: string;
  lastSyncedAt: number | null;
  lastSyncSummary: CloudSyncSummary | null;
  storageWarning: string | null;
  authError: string | null;
  pendingCount: number;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  queueProjectUpload: (project: StudioProject, immediate?: boolean) => void;
  deleteRemoteProject: (projectId: string) => Promise<void>;
}

interface UseCloudAuthOptions {
  onRemoteProjectsMerged: (projects: StudioProject[], activeOnly?: boolean) => Promise<void>;
  onNotify: (level: ToastLevel, title: string, detail?: string) => void;
}

export function useCloudAuth({
  onRemoteProjectsMerged,
  onNotify,
}: UseCloudAuthOptions): CloudAuthController {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncState, setSyncState] = useState<CloudSyncState>('local');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<CloudSyncSummary | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);

  const userRef = useRef<User | null>(null);
  const isOnlineRef = useRef(isOnline);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const uploadTimerRef = useRef<number | null>(null);
  const pendingMapRef = useRef<Map<string, StudioProject>>(new Map());
  const syncingRef = useRef(false);
  const onMergedRef = useRef(onRemoteProjectsMerged);
  const onNotifyRef = useRef(onNotify);

  userRef.current = user;
  isOnlineRef.current = isOnline;
  onMergedRef.current = onRemoteProjectsMerged;
  onNotifyRef.current = onNotify;

  const flushPendingUploads = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser || !isOnlineRef.current || syncingRef.current) return;
    if (pendingMapRef.current.size === 0) return;

    const batch = Array.from(pendingMapRef.current.values());
    pendingMapRef.current.clear();
    setPendingCount(0);
    setSyncState('syncing');

    try {
      let warning: string | null = null;
      for (const proj of batch) {
        const res = await uploadProjectToCloud(activeUser.uid, proj, { syncMedia: true });
        if (res.storageWarning && !warning) warning = res.storageWarning;
      }
      if (warning) setStorageWarning(warning);
      setLastSyncedAt(Date.now());
      setSyncState('synced');
      setAuthError(null);
    } catch (err) {
      // Re-queue unsynced items so nothing is lost
      for (const proj of batch) {
        if (!pendingMapRef.current.has(proj.id)) {
          pendingMapRef.current.set(proj.id, proj);
        }
      }
      setPendingCount(pendingMapRef.current.size);
      setSyncState(isOnlineRef.current ? 'error' : 'offline');
      onNotifyRef.current(
        'warning',
        'Perubahan tersimpan lokal',
        err instanceof Error ? err.message : 'Gagal menyinkronkan ke Cloud, akan dicoba ulang.',
      );
    }
  }, []);

  const performFullSync = useCallback(
    async (targetUser: User, showToast = false) => {
      if (!isOnlineRef.current) {
        setSyncState('offline');
        if (showToast) {
          onNotifyRef.current(
            'info',
            'Sedang offline',
            'Proyek tetap aman di penyimpanan lokal dan akan tersinkron saat online.',
          );
        }
        return;
      }
      if (syncingRef.current) return;
      syncingRef.current = true;
      setSyncState('syncing');
      setAuthError(null);

      try {
        const { summary, mergedProjects } = await pullAndSyncAllProjects(targetUser);
        setLastSyncedAt(summary.syncedAt);
        setLastSyncSummary(summary);
        setStorageWarning(summary.storageWarning);
        setSyncState('synced');
        await onMergedRef.current(mergedProjects, true);

        if (showToast) {
          const parts: string[] = [];
          if (summary.migratedCount > 0) parts.push(`${summary.migratedCount} proyek lokal diunggah`);
          else if (summary.uploadedCount > 0) parts.push(`${summary.uploadedCount} diperbarui ke cloud`);
          if (summary.downloadedCount > 0) parts.push(`${summary.downloadedCount} dimuat dari cloud`);
          onNotifyRef.current(
            'success',
            'Sinkronisasi Cloud selesai',
            parts.length > 0 ? parts.join(' • ') : 'Semua proyek sudah paling baru.',
          );
        }
      } catch (err) {
        const msg = formatFirebaseAuthError(err);
        setAuthError(msg);
        setSyncState(isOnlineRef.current ? 'error' : 'offline');
        if (showToast) {
          onNotifyRef.current('warning', 'Sinkronisasi Cloud tertunda', msg);
        }
      } finally {
        syncingRef.current = false;
        if (pendingMapRef.current.size > 0 && isOnlineRef.current) {
          void flushPendingUploads();
        }
      }
    },
    [flushPendingUploads],
  );

  // Monitor online / offline status
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      isOnlineRef.current = true;
      if (userRef.current) {
        void flushPendingUploads().then(() => {
          if (userRef.current) {
            void performFullSync(userRef.current, false);
          }
        });
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      isOnlineRef.current = false;
      setSyncState('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushPendingUploads, performFullSync]);

  // Listen to Firebase Auth state & attach/detach Firestore listener safely
  useEffect(() => {
    let authUnsub: (() => void) | null = null;
    try {
      const auth = getFirebaseAuthClient();
      void getRedirectResult(auth)
        .then((res) => {
          if (res?.user) {
            onNotifyRef.current(
              'success',
              'Berhasil masuk ke akun Google',
              `Selamat datang, ${res.user.displayName || res.user.email || 'Pengguna'}. Menyiapkan sinkronisasi cloud...`,
            );
          }
        })
        .catch((err) => {
          const message = formatFirebaseAuthError(err);
          setAuthError(message);
          onNotifyRef.current('error', 'Gagal masuk Google', message);
        });
      authUnsub = onAuthStateChanged(auth, (nextUser) => {
        if (unsubscribeRef.current) {
          unsubscribeRef.current();
          unsubscribeRef.current = null;
        }
        setUser(nextUser);
        userRef.current = nextUser;
        setAuthLoading(false);

        if (!nextUser) {
          setSyncState('local');
          setPendingCount(0);
          pendingMapRef.current.clear();
          return;
        }

        // First-login migration & bidirectional sync (never deletes local unsynced projects)
        void performFullSync(nextUser, false);

        // Live updates from other devices (HP <-> Laptop)
        unsubscribeRef.current = subscribeToCloudProjects(
          nextUser.uid,
          (remoteProjects) => {
            if (!isOnlineRef.current) return;
            void onMergedRef.current(remoteProjects, false);
          },
          (err) => {
            setAuthError(err.message);
            setSyncState(isOnlineRef.current ? 'error' : 'offline');
          },
        );
      });
    } catch (err) {
      setAuthLoading(false);
      setSyncState('local');
      setAuthError(err instanceof Error ? err.message : null);
    }

    return () => {
      if (authUnsub) authUnsub();
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
      if (uploadTimerRef.current) {
        window.clearTimeout(uploadTimerRef.current);
      }
    };
  }, [performFullSync]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const auth = getFirebaseAuthClient();
      const provider = createGoogleProvider();
      const credential = await signInWithPopup(auth, provider);
      onNotifyRef.current(
        'success',
        'Berhasil masuk ke akun Google',
        `Selamat datang, ${credential.user.displayName || credential.user.email || 'Pengguna'}. Menyiapkan sinkronisasi cloud...`,
      );
      await performFullSync(credential.user, true);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        try {
          const auth = getFirebaseAuthClient();
          const provider = createGoogleProvider();
          onNotifyRef.current(
            'info',
            'Membuka halaman login Google...',
            'Popup diblokir browser, dialihkan otomatis ke halaman login Google.',
          );
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectErr) {
          const message = formatFirebaseAuthError(redirectErr);
          setAuthError(message);
          onNotifyRef.current('error', 'Gagal masuk Google', message);
          return;
        }
      }
      const message = formatFirebaseAuthError(err);
      setAuthError(message);
      onNotifyRef.current('error', 'Gagal masuk Google', message);
    } finally {
      setAuthBusy(false);
    }
  }, [performFullSync]);

  const signOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      // Detach active listeners before signing out to prevent PERMISSION_DENIED race
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
      if (uploadTimerRef.current) {
        window.clearTimeout(uploadTimerRef.current);
        uploadTimerRef.current = null;
      }
      const auth = getFirebaseAuthClient();
      await firebaseSignOut(auth);
      setSyncState('local');
      setStorageWarning(null);
      setAuthError(null);
      setPendingCount(0);
      pendingMapRef.current.clear();
      onNotifyRef.current(
        'info',
        'Keluar dari akun Google',
        'Semua proyek lokal Anda tetap aman tersimpan di perangkat ini.',
      );
    } catch (err) {
      onNotifyRef.current('error', 'Gagal keluar akun', formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const syncNow = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser) {
      await signInWithGoogle();
      return;
    }
    await flushPendingUploads();
    await performFullSync(activeUser, true);
  }, [flushPendingUploads, performFullSync, signInWithGoogle]);

  const queueProjectUpload = useCallback(
    (project: StudioProject, immediate = false) => {
      if (!userRef.current) return;
      pendingMapRef.current.set(project.id, project);
      setPendingCount(pendingMapRef.current.size);

      if (!isOnlineRef.current) {
        setSyncState('offline');
        return;
      }

      if (uploadTimerRef.current) {
        window.clearTimeout(uploadTimerRef.current);
        uploadTimerRef.current = null;
      }

      if (immediate) {
        void flushPendingUploads();
      } else {
        setSyncState('syncing');
        uploadTimerRef.current = window.setTimeout(() => {
          void flushPendingUploads();
        }, 1200);
      }
    },
    [flushPendingUploads],
  );

  const deleteRemoteProject = useCallback(async (projectId: string) => {
    const activeUser = userRef.current;
    if (!activeUser || !isOnlineRef.current) return;
    try {
      await deleteProjectFromCloud(activeUser.uid, projectId);
    } catch {
      // Non-fatal: local delete already completed
    }
  }, []);

  const syncStatusLabel = getSyncStatusLabel(syncState, Boolean(user), pendingCount);

  return {
    user,
    authLoading,
    authBusy,
    isOnline,
    syncState,
    syncStatusLabel,
    lastSyncedAt,
    lastSyncSummary,
    storageWarning,
    authError,
    pendingCount,
    signInWithGoogle,
    signOut,
    syncNow,
    queueProjectUpload,
    deleteRemoteProject,
  };
}
