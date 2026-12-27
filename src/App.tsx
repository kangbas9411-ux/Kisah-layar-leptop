import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type {
  AspectRatio,
  ExportedVideoFile,
  ExportProgressState,
  NavTabId,
  SocialAccountStatus,
  SocialPlatformId,
} from './types/studio';
import { BottomNav, type BottomNavSection } from './components/BottomNav';
import { Header } from './components/Header';
import { ProjectModal } from './components/ProjectModal';
import { SidebarNav } from './components/SidebarNav';
import { ToastContainer } from './components/ToastContainer';
import { useAutoStudioActions } from './hooks/useAutoStudioActions';
import { useCloudAuth } from './hooks/useCloudAuth';
import { useProjectStore } from './hooks/useProjectStore';
import { useToast } from './hooks/useToast';
import { EditorAdeganPage } from './pages/EditorAdeganPage';
import { EksporPage } from './pages/EksporPage';
import { GaleriTabPage } from './pages/GaleriTabPage';
import { KirimPage } from './pages/KirimPage';
import { KolasePage } from './pages/KolasePage';
import { NarasiPage } from './pages/NarasiPage';
import { PengaturanPage } from './pages/PengaturanPage';
import { SubtitlePage } from './pages/SubtitlePage';
import { TeksOtomatisPage } from './pages/TeksOtomatisPage';
import { VideoStudioPage } from './pages/VideoStudioPage';
import {
  DEFAULT_SOCIAL_STATUS,
  getSocialAccountStatus,
  syncAndroidBackHandler,
} from './services/aiStudioBridge';
import {
  deleteGeneratedVideoFromDb,
  listGeneratedVideosFromDb,
  makeFullVideoStorageId,
  makeSceneVideoStorageId,
  saveGeneratedVideoToDb,
} from './services/projectDb';
import {
  checkVideoExportCapability,
  exportFullMergedVideo,
} from './services/videoExportService';
import { formatBytes } from './utils/format';

export const App: React.FC = () => {
  const { toasts, showToast, dismissToast } = useToast();
  const cloudUploadRef = useRef<(p: import('./types/studio').StudioProject, immediate?: boolean) => void>(() => {});
  const cloudDeleteRef = useRef<(projectId: string) => void>(() => {});

  const {
    project,
    projectsList,
    loading,
    saving,
    lastSavedAt,
    memoryWarning,
    updateProject,
    updateScene,
    saveNow,
    refreshMediaBytes,
    createNewProject,
    switchProject,
    duplicateProject,
    deleteProject,
    exportBackup,
    importBackup,
    applyRemoteProjectsMerge,
  } = useProjectStore(showToast, {
    onProjectSaved: (saved, immediate) => cloudUploadRef.current(saved, immediate),
    onProjectDeleted: (projectId) => cloudDeleteRef.current(projectId),
  });

  const cloudAuth = useCloudAuth({
    onRemoteProjectsMerged: async (remoteProjects) => {
      await applyRemoteProjectsMerge(remoteProjects);
    },
    onNotify: showToast,
  });
  cloudUploadRef.current = cloudAuth.queueProjectUpload;
  cloudDeleteRef.current = (projectId) => {
    void cloudAuth.deleteRemoteProject(projectId);
  };

  const [activeTab, setActiveTab] = useState<NavTabId>('video');
  const [selectedSceneIndex, setSelectedSceneIndex] = useState(0);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [kirimPlatform, setKirimPlatform] = useState<SocialPlatformId>('youtube');
  const [kirimMenuOpen, setKirimMenuOpen] = useState(false);
  const [navHistory, setNavHistory] = useState<
    Array<{ tab: NavTabId; kirimPlatform: SocialPlatformId }>
  >([]);
  const [socialAccountStatus, setSocialAccountStatus] =
    useState<SocialAccountStatus>(DEFAULT_SOCIAL_STATUS);

  const [generatedFullVideo, setGeneratedFullVideo] = useState<ExportedVideoFile | null>(null);
  const [generatedSceneVideos, setGeneratedSceneVideos] = useState<ExportedVideoFile[]>([]);
  const [generatedVideosByRatio, setGeneratedVideosByRatio] = useState<
    Partial<Record<AspectRatio, ExportedVideoFile>>
  >({});

  const [globalRenderProgress, setGlobalRenderProgress] = useState<ExportProgressState>({
    active: false,
    label: '',
    percent: 0,
  });
  const globalRenderAbortRef = useRef<AbortController | null>(null);
  const latestProjectRef = useRef(project);
  latestProjectRef.current = project;

  const suppressNextPopStateRef = useRef(false);
  const navStateRef = useRef({
    activeTab,
    kirimPlatform,
    navHistory,
    projectModalOpen,
    kirimMenuOpen,
  });
  navStateRef.current = {
    activeTab,
    kirimPlatform,
    navHistory,
    projectModalOpen,
    kirimMenuOpen,
  };

  useEffect(() => {
    const projectId = project?.id;
    if (!projectId) {
      setGeneratedFullVideo(null);
      setGeneratedSceneVideos([]);
      setGeneratedVideosByRatio({});
      return;
    }

    let cancelled = false;
    setGeneratedFullVideo(null);
    setGeneratedSceneVideos([]);
    setGeneratedVideosByRatio({});

    void listGeneratedVideosFromDb(projectId)
      .then((records) => {
        if (cancelled) return;
        const byRatio: Partial<Record<AspectRatio, ExportedVideoFile>> = {};
        let primaryFull: ExportedVideoFile | null = null;
        let newestFullTime = -1;
        const scenes: ExportedVideoFile[] = [];

        for (const rec of records) {
          const item: ExportedVideoFile = {
            id: rec.id,
            fileName: rec.fileName,
            mimeType: rec.mimeType,
            extension: rec.extension,
            blob: rec.blob,
            sizeBytes: rec.sizeBytes,
            durationSec: rec.durationSec,
            sceneNumber: rec.sceneNumber,
          };
          if (rec.kind === 'full') {
            const ratio: AspectRatio = rec.aspectRatio ?? '16:9';
            byRatio[ratio] = item;
            if (
              rec.isActiveFull ||
              (primaryFull === null && ratio === latestProjectRef.current?.aspectRatio) ||
              rec.createdAt > newestFullTime
            ) {
              if (!primaryFull || rec.isActiveFull || rec.createdAt > newestFullTime) {
                primaryFull = item;
                newestFullTime = rec.createdAt;
              }
            }
          } else if (rec.kind === 'scene') {
            scenes.push(item);
          }
        }

        const activeRatio = latestProjectRef.current?.aspectRatio;
        if (activeRatio && byRatio[activeRatio]) {
          primaryFull = byRatio[activeRatio] ?? primaryFull;
        }

        scenes.sort((a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0));
        setGeneratedVideosByRatio(byRatio);
        setGeneratedFullVideo(primaryFull);
        setGeneratedSceneVideos(scenes);
      })
      .catch(() => {
        // Ignore DB read errors silently on startup
      });

    return () => {
      cancelled = true;
    };
  }, [project?.id]);

  useEffect(() => {
    let mounted = true;
    void getSocialAccountStatus().then((status) => {
      if (mounted) {
        setSocialAccountStatus(status);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const navigateTo = useCallback((nextTab: NavTabId, nextPlatform?: SocialPlatformId) => {
    const cur = navStateRef.current;
    const targetPlatform = nextPlatform ?? cur.kirimPlatform;
    const sameScreen =
      nextTab === cur.activeTab &&
      (nextTab !== 'kirim' || targetPlatform === cur.kirimPlatform);
    if (sameScreen) {
      setKirimMenuOpen(false);
      return;
    }
    setNavHistory((prev) => [
      ...prev.slice(-29),
      { tab: cur.activeTab, kirimPlatform: cur.kirimPlatform },
    ]);
    setKirimMenuOpen(false);
    setActiveTab(nextTab);
    if (nextPlatform) {
      setKirimPlatform(nextPlatform);
    }
    try {
      window.history.pushState({ kisahNav: true, tab: nextTab }, '');
    } catch {
      // ignore history errors
    }
  }, []);

  const performBackStep = useCallback((fromBrowserPopState: boolean): boolean => {
    const cur = navStateRef.current;
    if (cur.kirimMenuOpen) {
      setKirimMenuOpen(false);
      return true;
    }
    if (cur.projectModalOpen) {
      setProjectModalOpen(false);
      return true;
    }
    if (cur.navHistory.length > 0) {
      const previous = cur.navHistory[cur.navHistory.length - 1];
      setNavHistory((prev) => prev.slice(0, -1));
      setActiveTab(previous.tab);
      setKirimPlatform(previous.kirimPlatform);
      if (!fromBrowserPopState) {
        try {
          if ((window.history.state as { kisahNav?: boolean } | null)?.kisahNav) {
            suppressNextPopStateRef.current = true;
            window.history.back();
          }
        } catch {
          // ignore
        }
      }
      return true;
    }
    if (cur.activeTab !== 'video') {
      setActiveTab('video');
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const canGoBack =
      navHistory.length > 0 || activeTab !== 'video' || projectModalOpen || kirimMenuOpen;
    syncAndroidBackHandler(canGoBack);
  }, [navHistory.length, activeTab, projectModalOpen, kirimMenuOpen]);

  useEffect(() => {
    const win = window as unknown as {
      __kisahHandleAndroidBack?: () => boolean;
    };
    win.__kisahHandleAndroidBack = () => performBackStep(false);

    const handlePopState = () => {
      if (suppressNextPopStateRef.current) {
        suppressNextPopStateRef.current = false;
        return;
      }
      performBackStep(true);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const cur = navStateRef.current;
        if (cur.kirimMenuOpen) {
          setKirimMenuOpen(false);
        } else if (cur.projectModalOpen) {
          setProjectModalOpen(false);
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      delete win.__kisahHandleAndroidBack;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [performBackStep]);

  const handleFullVideoGenerated = useCallback(
    (file: ExportedVideoFile, ratioOverride?: AspectRatio) => {
      const activeProj = latestProjectRef.current;
      const ratio = ratioOverride ?? activeProj?.aspectRatio ?? '16:9';
      setGeneratedFullVideo(file);
      setGeneratedVideosByRatio((prev) => ({
        ...prev,
        [ratio]: file,
      }));
      if (activeProj?.id) {
        void saveGeneratedVideoToDb({
          id: makeFullVideoStorageId(activeProj.id, ratio),
          projectId: activeProj.id,
          kind: 'full',
          aspectRatio: ratio,
          isActiveFull: true,
          fileName: file.fileName,
          mimeType: file.mimeType,
          extension: file.extension,
          blob: file.blob,
          sizeBytes: file.sizeBytes,
          durationSec: file.durationSec,
          createdAt: Date.now(),
        });
      }
    },
    [],
  );

  const handleSceneVideosGenerated = useCallback((files: ExportedVideoFile[]) => {
    const sorted = [...files].sort((a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0));
    setGeneratedSceneVideos(sorted);
    const activeProj = latestProjectRef.current;
    if (activeProj?.id) {
      const now = Date.now();
      for (const file of sorted) {
        const sceneNum = file.sceneNumber ?? 1;
        void saveGeneratedVideoToDb({
          id: makeSceneVideoStorageId(activeProj.id, sceneNum),
          projectId: activeProj.id,
          kind: 'scene',
          sceneNumber: sceneNum,
          fileName: file.fileName,
          mimeType: file.mimeType,
          extension: file.extension,
          blob: file.blob,
          sizeBytes: file.sizeBytes,
          durationSec: file.durationSec,
          createdAt: now,
        });
      }
    }
  }, []);

  const upsertGeneratedSceneVideo = useCallback((file: ExportedVideoFile) => {
    setGeneratedSceneVideos((prev) => {
      const filtered = prev.filter((item) => item.sceneNumber !== file.sceneNumber);
      return [...filtered, file].sort((a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0));
    });
    const activeProj = latestProjectRef.current;
    if (activeProj?.id) {
      const sceneNum = file.sceneNumber ?? 1;
      void saveGeneratedVideoToDb({
        id: makeSceneVideoStorageId(activeProj.id, sceneNum),
        projectId: activeProj.id,
        kind: 'scene',
        sceneNumber: sceneNum,
        fileName: file.fileName,
        mimeType: file.mimeType,
        extension: file.extension,
        blob: file.blob,
        sizeBytes: file.sizeBytes,
        durationSec: file.durationSec,
        createdAt: Date.now(),
      });
    }
  }, []);

  const handleDeleteGeneratedFullVideo = useCallback(() => {
    const activeProj = latestProjectRef.current;
    const targetFile = generatedFullVideo;
    if (!targetFile) return;

    const matchedRatios = (Object.keys(generatedVideosByRatio) as AspectRatio[]).filter(
      (r) =>
        generatedVideosByRatio[r]?.id === targetFile.id ||
        generatedVideosByRatio[r]?.fileName === targetFile.fileName,
    );
    const ratiosToRemove =
      matchedRatios.length > 0
        ? matchedRatios
        : [activeProj?.aspectRatio ?? '16:9'];

    const nextByRatio: Partial<Record<AspectRatio, ExportedVideoFile>> = {
      ...generatedVideosByRatio,
    };
    for (const r of ratiosToRemove) {
      delete nextByRatio[r];
    }

    const fallbackFull = Object.values(nextByRatio).find((v): v is ExportedVideoFile => Boolean(v)) ?? null;
    setGeneratedVideosByRatio(nextByRatio);
    setGeneratedFullVideo(fallbackFull);

    if (activeProj?.id) {
      for (const r of ratiosToRemove) {
        void deleteGeneratedVideoFromDb(makeFullVideoStorageId(activeProj.id, r));
      }
    }
  }, [generatedFullVideo, generatedVideosByRatio]);

  const handleDeleteGeneratedSceneVideo = useCallback((sceneNumber: number) => {
    setGeneratedSceneVideos((prev) => prev.filter((item) => item.sceneNumber !== sceneNumber));
    const activeProj = latestProjectRef.current;
    if (activeProj?.id) {
      void deleteGeneratedVideoFromDb(makeSceneVideoStorageId(activeProj.id, sceneNumber));
    }
  }, []);

  const {
    aiBusy,
    ttsBusy,
    isSpeakingAudio,
    busy: autoBusy,
    statusLabel,
    generateAutoTextWithGemini,
    synthesizeVoiceWavForScene,
    synthesizeVoiceWavForAllScenes,
    cancelTtsBatch,
    speakAndApplySelectedVoice,
    stopVoiceAudioPlayback,
    generateAllTextsAndVoices,
    fitAllSceneDurationsToNarration,
    smartMatchProjectImagesAndDurations,
  } = useAutoStudioActions({
    project,
    onUpdateProject: updateProject,
    onUpdateScene: updateScene,
    onRefreshMediaBytes: refreshMediaBytes,
    onNotify: showToast,
  });

  if (loading || !project) {
    return (
      <div className="studio-shell" style={{ justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <div className="studio-card" style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 className="card-title" style={{ justifyContent: 'center' }}>KisahLayar Studio</h1>
          <p className="card-subtitle">Memuat proyek dari IndexedDB...</p>
        </div>
      </div>
    );
  }

  const bottomSection: BottomNavSection =
    activeTab === 'teks' || activeTab === 'cerita' || activeTab === 'subtitle'
      ? 'teks'
      : activeTab === 'galeri' ||
          activeTab === 'kolase' ||
          activeTab === 'editor' ||
          activeTab === 'pratinjau' ||
          activeTab === 'ekspor'
        ? 'galeri'
        : activeTab === 'kirim'
          ? 'kirim'
          : activeTab === 'pengaturan'
            ? 'pengaturan'
            : 'video';

  const handleQuickGenerate = async () => {
    if (autoBusy || globalRenderProgress.active) return;
    navigateTo('video');
    try {
      await generateAllTextsAndVoices();
      await new Promise((resolve) => setTimeout(resolve, 120));

      const freshProject = latestProjectRef.current;
      const cap = checkVideoExportCapability();
      if (!freshProject || freshProject.scenes.length === 0 || !cap.supported) {
        return;
      }

      const controller = new AbortController();
      globalRenderAbortRef.current = controller;
      setGlobalRenderProgress({
        active: true,
        label: 'Menyiapkan hasil video di Galeri...',
        percent: 5,
      });

      try {
        const exported = await exportFullMergedVideo(
          freshProject,
          '720p',
          cap,
          setGlobalRenderProgress,
          controller.signal,
        );
        handleFullVideoGenerated(exported, freshProject.aspectRatio);
        showToast(
          'success',
          'Video selesai digenerate!',
          `Siap di Galeri (${formatBytes(exported.sizeBytes)}).`,
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          showToast('info', 'Render video dibatalkan', 'Naskah & suara tetap tersimpan.');
        } else {
          showToast(
            'warning',
            'Naskah siap, video belum dirender',
            err instanceof Error ? err.message : undefined,
          );
        }
      } finally {
        globalRenderAbortRef.current = null;
        setGlobalRenderProgress({ active: false, label: '', percent: 0 });
      }
    } catch (err) {
      showToast(
        'error',
        'Gagal menjalankan Generate',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const sectionLabelMap: Record<NavTabId, string> = {
    video: 'Studio Adegan',
    teks: 'Cerita & Narasi',
    cerita: 'Cerita & Narasi',
    subtitle: 'Editor Subtitle',
    kolase: 'Kolase Pintar',
    narasi: 'Audio & Musik',
    editor: 'Editor Adegan',
    galeri: 'Hasil Video',
    pratinjau: 'Hasil Video',
    ekspor: 'Ekspor Video',
    kirim:
      kirimPlatform === 'youtube_shorts'
        ? 'Kirim • YouTube Shorts'
        : kirimPlatform === 'facebook'
          ? 'Kirim • Facebook'
          : 'Kirim • YouTube',
    pengaturan: 'Pengaturan',
  };

  return (
    <div className="studio-shell">
      <div className="app-layout-frame">
        <SidebarNav
          projectName={project.name}
          sceneCount={project.scenes.length}
          aspectRatio={project.aspectRatio}
          activeTab={activeTab}
          activeKirimPlatform={kirimPlatform}
          accountStatus={socialAccountStatus}
          saving={saving}
          onSelectTab={(tab) => navigateTo(tab)}
          onSelectKirimPlatform={(targetPlatform) => navigateTo('kirim', targetPlatform)}
          onOpenProjects={() => setProjectModalOpen(true)}
          userEmail={cloudAuth.user?.email}
          userDisplayName={cloudAuth.user?.displayName}
          userPhotoUrl={cloudAuth.user?.photoURL}
          authBusy={cloudAuth.authBusy}
          syncState={cloudAuth.syncState}
          syncStatusLabel={cloudAuth.syncStatusLabel}
          onSignInGoogle={() => void cloudAuth.signInWithGoogle()}
          onSignOutGoogle={() => void cloudAuth.signOut()}
          onSyncNow={() => void cloudAuth.syncNow()}
        />

        <div className="desktop-workspace">
          <Header
            projectName={project.name}
            sectionTitle={sectionLabelMap[activeTab]}
            aspectRatio={project.aspectRatio}
            sceneCount={project.scenes.length}
            saving={saving}
            generating={autoBusy || globalRenderProgress.active}
            onOpenProjects={() => setProjectModalOpen(true)}
            onQuickGenerate={() => void handleQuickGenerate()}
            userEmail={cloudAuth.user?.email}
            userDisplayName={cloudAuth.user?.displayName}
            userPhotoUrl={cloudAuth.user?.photoURL}
            authBusy={cloudAuth.authBusy}
            syncState={cloudAuth.syncState}
            syncStatusLabel={cloudAuth.syncStatusLabel}
            onSignInGoogle={() => void cloudAuth.signInWithGoogle()}
            onSignOutGoogle={() => void cloudAuth.signOut()}
            onSyncNow={() => void cloudAuth.syncNow()}
          />

          <main className="studio-main">
        {memoryWarning && (
          <div className="alert-banner alert-warning" style={{ marginBottom: 12 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{memoryWarning}</span>
          </div>
        )}

        {activeTab === 'video' && (
          <VideoStudioPage
            project={project}
            selectedSceneIndex={selectedSceneIndex}
            onSelectSceneIndex={setSelectedSceneIndex}
            aiBusy={aiBusy}
            ttsBusy={ttsBusy}
            isSpeakingAudio={isSpeakingAudio}
            busyStatus={statusLabel}
            onUpdateProject={updateProject}
            onUpdateScene={updateScene}
            onRefreshMediaBytes={refreshMediaBytes}
            onNotify={showToast}
            onGenerateGeminiText={generateAutoTextWithGemini}
            onSelectVoiceAndSpeak={speakAndApplySelectedVoice}
            onStopVoiceAudio={stopVoiceAudioPlayback}
            onSynthesizeSceneVoice={synthesizeVoiceWavForScene}
            onSynthesizeAllVoices={synthesizeVoiceWavForAllScenes}
            onCancelTts={cancelTtsBatch}
            onSmartMatchImages={smartMatchProjectImagesAndDurations}
            onFitDurations={fitAllSceneDurationsToNarration}
            onFullVideoGenerated={handleFullVideoGenerated}
            globalRenderProgress={globalRenderProgress}
            onCancelGlobalRender={() => globalRenderAbortRef.current?.abort()}
          />
        )}

        {(activeTab === 'teks' || activeTab === 'cerita') && (
          <TeksOtomatisPage
            project={project}
            selectedSceneIndex={selectedSceneIndex}
            onSelectSceneIndex={setSelectedSceneIndex}
            aiBusy={aiBusy}
            ttsBusy={ttsBusy}
            busyStatus={statusLabel}
            onUpdateProject={updateProject}
            onUpdateScene={updateScene}
            onNotify={showToast}
            onGenerateGeminiText={generateAutoTextWithGemini}
            onSynthesizeAllVoices={synthesizeVoiceWavForAllScenes}
            onSmartMatchImages={smartMatchProjectImagesAndDurations}
            onFitDurations={fitAllSceneDurationsToNarration}
            onGoToVideoStudio={() => navigateTo('video')}
          />
        )}

        {(activeTab === 'galeri' || activeTab === 'pratinjau') && (
          <GaleriTabPage
            project={project}
            generatedFullVideo={generatedFullVideo}
            generatedSceneVideos={generatedSceneVideos}
            generatedVideosByRatio={generatedVideosByRatio}
            onFullVideoGenerated={handleFullVideoGenerated}
            onSceneVideosGenerated={handleSceneVideosGenerated}
            onUpsertSceneVideo={upsertGeneratedSceneVideo}
            onDeleteFullVideo={handleDeleteGeneratedFullVideo}
            onDeleteSceneVideo={handleDeleteGeneratedSceneVideo}
            onOpenKirimWithPlatform={(targetPlatform) =>
              navigateTo('kirim', targetPlatform)
            }
            onNotify={showToast}
          />
        )}

        {activeTab === 'kirim' && (
          <KirimPage
            project={project}
            initialPlatform={kirimPlatform}
            accountStatus={socialAccountStatus}
            onAccountStatusChange={setSocialAccountStatus}
            generatedFullVideo={generatedFullVideo}
            generatedSceneVideos={generatedSceneVideos}
            generatedVideosByRatio={generatedVideosByRatio}
            onFullVideoGenerated={handleFullVideoGenerated}
            onNotify={showToast}
          />
        )}

        {activeTab === 'kolase' && (
          <KolasePage
            project={project}
            onUpdateProject={updateProject}
            onRefreshMediaBytes={refreshMediaBytes}
            onNotify={showToast}
          />
        )}

        {activeTab === 'editor' && (
          <EditorAdeganPage
            project={project}
            selectedSceneIndex={selectedSceneIndex}
            onSelectSceneIndex={setSelectedSceneIndex}
            onUpdateProject={updateProject}
            onUpdateScene={updateScene}
            onRefreshMediaBytes={refreshMediaBytes}
            onNotify={showToast}
            onGoToSubtitleTab={() => navigateTo('subtitle')}
            onGoToAudioTab={() => navigateTo('narasi')}
          />
        )}

        {activeTab === 'narasi' && (
          <NarasiPage
            project={project}
            selectedSceneIndex={selectedSceneIndex}
            onSelectSceneIndex={setSelectedSceneIndex}
            onUpdateProject={updateProject}
            onUpdateScene={updateScene}
            onRefreshMediaBytes={refreshMediaBytes}
            onNotify={showToast}
          />
        )}

        {activeTab === 'subtitle' && (
          <SubtitlePage
            project={project}
            selectedSceneIndex={selectedSceneIndex}
            onSelectSceneIndex={setSelectedSceneIndex}
            onUpdateProject={updateProject}
            onUpdateScene={updateScene}
            onNotify={showToast}
          />
        )}

        {activeTab === 'ekspor' && (
          <EksporPage
            project={project}
            onUpdateProject={updateProject}
            onNotify={showToast}
            onFullVideoGenerated={handleFullVideoGenerated}
            onSceneVideosGenerated={handleSceneVideosGenerated}
          />
        )}

        {activeTab === 'pengaturan' && (
          <PengaturanPage
            project={project}
            saving={saving}
            lastSavedAt={lastSavedAt}
            onSaveNow={saveNow}
            onOpenProjectsModal={() => setProjectModalOpen(true)}
            onUpdateProject={updateProject}
            onNotify={showToast}
            userEmail={cloudAuth.user?.email}
            userDisplayName={cloudAuth.user?.displayName}
            userPhotoUrl={cloudAuth.user?.photoURL}
            authBusy={cloudAuth.authBusy}
            syncState={cloudAuth.syncState}
            syncStatusLabel={cloudAuth.syncStatusLabel}
            lastSyncedAt={cloudAuth.lastSyncedAt}
            lastSyncSummary={cloudAuth.lastSyncSummary}
            storageWarning={cloudAuth.storageWarning}
            authError={cloudAuth.authError}
            onSignInGoogle={() => void cloudAuth.signInWithGoogle()}
            onSignOutGoogle={() => void cloudAuth.signOut()}
            onSyncNow={() => void cloudAuth.syncNow()}
          />
        )}
          </main>
        </div>
      </div>

      <BottomNav
        activeSection={bottomSection}
        activeKirimPlatform={kirimPlatform}
        accountStatus={socialAccountStatus}
        kirimMenuOpen={kirimMenuOpen}
        onKirimMenuOpenChange={setKirimMenuOpen}
        onSelectSection={(section) => navigateTo(section)}
        onSelectKirimPlatform={(targetPlatform) => navigateTo('kirim', targetPlatform)}
      />

      <ProjectModal
        open={projectModalOpen}
        activeProject={project}
        projectsList={projectsList}
        onClose={() => setProjectModalOpen(false)}
        onCreateProject={createNewProject}
        onRenameActive={(name) => updateProject((prev) => ({ ...prev, name }), true)}
        onSwitchProject={switchProject}
        onDuplicateProject={duplicateProject}
        onDeleteProject={deleteProject}
        onExportBackup={exportBackup}
        onImportBackup={importBackup}
        onNotify={showToast}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default App;
