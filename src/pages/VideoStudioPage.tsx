import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Download,
  LayoutGrid,
  Music,
  Palette,
  Pause,
  Play,
  Ratio,
  Share2,
  Type,
  UserRoundCheck,
} from 'lucide-react';
import type {
  ExportedVideoFile,
  ExportProgressState,
  SceneItem,
  StudioProject,
  ToastLevel,
  VoicePreference,
} from '../types/studio';
import { CodecConsentModal } from '../components/CodecConsentModal';
import { StudioToolDrawer, type StudioToolTab } from '../components/StudioToolDrawer';
import { useMediaBlobUrl } from '../hooks/useBlobUrl';
import { shareBlobNative } from '../services/aiStudioBridge';
import { triggerBlobDownload } from '../services/downloadService';
import { getMusicMoodLabel, getSynthesizedMusicWavBlob } from '../services/musicSynthService';
import { getMediaBlobFromDb } from '../services/projectDb';
import { renderSceneFrame } from '../services/videoCanvasRenderer';
import {
  checkVideoExportCapability,
  exportFullMergedVideo,
  type VideoCodecCapability,
} from '../services/videoExportService';
import { formatBytes } from '../utils/format';
import { getMotionLabel } from '../utils/motionMath';
import { resolveEffectiveSceneDurationSec } from '../utils/sceneDuration';

interface VideoStudioPageProps {
  project: StudioProject;
  selectedSceneIndex: number;
  onSelectSceneIndex: (idx: number) => void;
  aiBusy: boolean;
  ttsBusy: boolean;
  isSpeakingAudio: boolean;
  busyStatus: string;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onUpdateScene: (
    sceneId: string,
    updater: (sc: SceneItem) => SceneItem,
    immediate?: boolean,
  ) => void;
  onRefreshMediaBytes: (projectId: string) => Promise<void>;
  onNotify: (level: ToastLevel, title: string, detail?: string) => void;
  onGenerateGeminiText: (opts?: {
    promptOverride?: string;
    styleOverride?: string;
    sceneCountOverride?: number;
  }) => Promise<unknown>;
  onSelectVoiceAndSpeak: (opts: {
    scene: SceneItem;
    sceneIndex: number;
    voicePreferenceOverride?: VoicePreference;
    syncAllScenes?: boolean;
  }) => Promise<void>;
  onStopVoiceAudio: () => void;
  onSynthesizeSceneVoice?: (
    scene: SceneItem,
    sceneIndex: number,
    overrideText?: string,
    voicePreferenceOverride?: VoicePreference,
  ) => Promise<boolean>;
  onSynthesizeAllVoices?: (
    scenesOverride?: SceneItem[],
    voicePreferenceOverride?: VoicePreference,
    options?: { onlyMissing?: boolean },
  ) => Promise<number>;
  onCancelTts?: () => void;
  onSmartMatchImages?: () => Promise<void>;
  onFitDurations?: () => void;
  onFullVideoGenerated: (video: ExportedVideoFile) => void;
  globalRenderProgress?: ExportProgressState;
  onCancelGlobalRender?: () => void;
}

const ThumbnailTile: React.FC<{
  index: number;
  blobId: string | null;
  linkedSceneNumber: number | null;
  active: boolean;
  onClick: () => void;
}> = ({ index, blobId, linkedSceneNumber, active, onClick }) => {
  const media = useMediaBlobUrl(blobId);
  return (
    <button
      type="button"
      className={`thumb-card ${active ? 'active' : ''}`}
      onClick={onClick}
      aria-label={`Pilih gambar ${index + 1}`}
    >
      {media.url ? (
        <img src={media.url} alt={`Pratinjau ${index + 1}`} />
      ) : (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            fontSize: '0.68rem',
            color: 'var(--text-muted)',
          }}
        >
          Kosong
        </div>
      )}
      <span className="thumb-badge">
        #{index + 1}
        {linkedSceneNumber ? ` A${linkedSceneNumber}` : ''}
      </span>
    </button>
  );
};

function getCanvasStageSize(ratio: StudioProject['aspectRatio']): { width: number; height: number } {
  switch (ratio) {
    case '9:16':
      return { width: 450, height: 800 };
    case '1:1':
      return { width: 600, height: 600 };
    default:
      return { width: 800, height: 450 };
  }
}

export const VideoStudioPage: React.FC<VideoStudioPageProps> = ({
  project,
  selectedSceneIndex,
  onSelectSceneIndex,
  aiBusy,
  ttsBusy,
  isSpeakingAudio,
  busyStatus,
  onUpdateProject,
  onUpdateScene,
  onRefreshMediaBytes,
  onNotify,
  onGenerateGeminiText,
  onSelectVoiceAndSpeak,
  onStopVoiceAudio,
  onSynthesizeSceneVoice,
  onSynthesizeAllVoices,
  onCancelTts,
  onSmartMatchImages,
  onFitDurations,
  onFullVideoGenerated,
  globalRenderProgress,
  onCancelGlobalRender,
}) => {
  const safeIdx = Math.min(selectedSceneIndex, Math.max(0, project.scenes.length - 1));
  const activeScene = project.scenes[safeIdx] ?? project.scenes[0];

  const [activeTool, setActiveTool] = useState<StudioToolTab>('suara');
  const [isPlayingFlow, setIsPlayingFlow] = useState(false);
  const [flowElapsedSec, setFlowElapsedSec] = useState(0);
  const [cachedImages, setCachedImages] = useState<Record<string, HTMLImageElement>>({});
  const [cachedAudioUrls, setCachedAudioUrls] = useState<Record<string, string>>({});
  const [bgMusicUrl, setBgMusicUrl] = useState<string | null>(null);

  const [exportProgress, setExportProgress] = useState<ExportProgressState>({
    active: false,
    label: '',
    percent: 0,
  });
  const [pendingConsent, setPendingConsent] = useState<{
    action: 'download' | 'share';
    capability: VideoCodecCapability;
  } | null>(null);
  const [lastExportedVideo, setLastExportedVideo] = useState<ExportedVideoFile | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const voiceAudioElRef = useRef<HTMLAudioElement | null>(null);
  const musicAudioElRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const playStartWallRef = useRef(0);
  const playingSceneIdRef = useRef<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const codecCapability = useMemo(() => checkVideoExportCapability(), []);
  const subtitleEnabled = project.autoSubtitleEnabled !== false;
  const musicMood = project.backgroundMusicMood ?? 'none';

  // Load images & audio URLs for all scenes so continuous flow plays seamlessly
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    const loadAllMedia = async () => {
      const nextImages: Record<string, HTMLImageElement> = {};
      const nextAudioUrls: Record<string, string> = {};

      for (const sc of project.scenes) {
        if (sc.imageBlobId && !nextImages[sc.imageBlobId]) {
          const rec = await getMediaBlobFromDb(sc.imageBlobId);
          if (rec && !cancelled) {
            const url = URL.createObjectURL(rec.blob);
            createdUrls.push(url);
            const img = await new Promise<HTMLImageElement | null>((resolve) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => resolve(null);
              el.src = url;
            });
            if (img && !cancelled) {
              nextImages[sc.imageBlobId] = img;
            }
          }
        }
        if (sc.audioBlobId && !nextAudioUrls[sc.audioBlobId]) {
          const audioRec = await getMediaBlobFromDb(sc.audioBlobId);
          if (audioRec && !cancelled) {
            const audioUrl = URL.createObjectURL(audioRec.blob);
            createdUrls.push(audioUrl);
            nextAudioUrls[sc.audioBlobId] = audioUrl;
          }
        }
      }

      if (!cancelled) {
        setCachedImages(nextImages);
        setCachedAudioUrls(nextAudioUrls);
      }
    };

    void loadAllMedia();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [project.scenes]);

  // Prepare background music Blob URL for live playback
  useEffect(() => {
    let cancelled = false;
    let ownedUrl: string | null = null;

    const loadBg = async () => {
      if (musicMood === 'none') {
        setBgMusicUrl(null);
        return;
      }
      if (musicMood === 'custom' && project.backgroundMusicBlobId) {
        const rec = await getMediaBlobFromDb(project.backgroundMusicBlobId);
        if (rec && !cancelled) {
          ownedUrl = URL.createObjectURL(rec.blob);
          setBgMusicUrl(ownedUrl);
        }
        return;
      }
      if (musicMood !== 'custom') {
        const wav = getSynthesizedMusicWavBlob(musicMood);
        if (!cancelled) {
          ownedUrl = URL.createObjectURL(wav);
          setBgMusicUrl(ownedUrl);
        }
      }
    };

    void loadBg();
    return () => {
      cancelled = true;
      if (ownedUrl) URL.revokeObjectURL(ownedUrl);
    };
  }, [musicMood, project.backgroundMusicBlobId]);

  // Render active scene frame onto Canvas whenever idle or animating
  useEffect(() => {
    if (!activeScene || !canvasRef.current) return;
    const { width, height } = getCanvasStageSize(project.aspectRatio);
    const canvas = canvasRef.current;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = activeScene.imageBlobId ? cachedImages[activeScene.imageBlobId] ?? null : null;
    renderSceneFrame(ctx, {
      scene: activeScene,
      sceneNumber: safeIdx + 1,
      image: img,
      defaultSubtitleStyle: project.defaultSubtitleStyle,
      elapsedSec: flowElapsedSec,
      canvasWidth: width,
      canvasHeight: height,
      showSubtitle: subtitleEnabled,
    });
  }, [
    activeScene,
    cachedImages,
    flowElapsedSec,
    project.aspectRatio,
    project.defaultSubtitleStyle,
    safeIdx,
    subtitleEnabled,
  ]);

  // Continuous multi-scene playback loop ("Putar Alur")
  useEffect(() => {
    if (!isPlayingFlow || !activeScene) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      voiceAudioElRef.current?.pause();
      musicAudioElRef.current?.pause();
      playingSceneIdRef.current = null;
      return;
    }

    const totalSceneDur = resolveEffectiveSceneDurationSec(
      activeScene,
      activeScene.audioDurationSec,
      project.voicePreference.rate,
    );
    const initialOffset = flowElapsedSec >= totalSceneDur ? 0 : flowElapsedSec;
    playStartWallRef.current = performance.now() - initialOffset * 1000;

    // Start scene voice audio if present & changed
    if (playingSceneIdRef.current !== activeScene.id) {
      playingSceneIdRef.current = activeScene.id;
      const voiceEl = voiceAudioElRef.current;
      const voiceUrl = activeScene.audioBlobId ? cachedAudioUrls[activeScene.audioBlobId] : null;
      if (voiceEl) {
        voiceEl.pause();
        if (voiceUrl) {
          voiceEl.src = voiceUrl;
          voiceEl.currentTime = initialOffset;
          voiceEl.volume = Math.max(0, Math.min(1, activeScene.audioVolume));
          voiceEl.play().catch(() => undefined);
        }
      }
    }

    // Start looping background music
    if (musicAudioElRef.current && bgMusicUrl) {
      if (musicAudioElRef.current.src !== bgMusicUrl) {
        musicAudioElRef.current.src = bgMusicUrl;
      }
      musicAudioElRef.current.volume = Math.max(0, Math.min(1, project.backgroundMusicVolume ?? 0.22));
      if (musicAudioElRef.current.paused) {
        musicAudioElRef.current.play().catch(() => undefined);
      }
    }

    const tick = () => {
      const elapsed = (performance.now() - playStartWallRef.current) / 1000;
      const voiceEl = voiceAudioElRef.current;
      const voiceStillPlaying =
        Boolean(activeScene.audioBlobId) &&
        voiceEl !== null &&
        !voiceEl.paused &&
        !voiceEl.ended &&
        Number.isFinite(voiceEl.duration) &&
        voiceEl.duration > 0 &&
        voiceEl.currentTime < voiceEl.duration - 0.08;

      if (elapsed >= totalSceneDur && !voiceStillPlaying) {
        if (safeIdx < project.scenes.length - 1) {
          setFlowElapsedSec(0);
          onSelectSceneIndex(safeIdx + 1);
          return;
        }
        // Reached end of flow
        setIsPlayingFlow(false);
        setFlowElapsedSec(0);
        onSelectSceneIndex(0);
        return;
      }
      setFlowElapsedSec(elapsed);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlayingFlow, safeIdx, activeScene?.id, activeScene?.durationSec, activeScene?.audioDurationSec, project.voicePreference.rate, bgMusicUrl, cachedAudioUrls]);

  // Reset elapsed when manually changing scene while paused
  const selectScene = (idx: number) => {
    setFlowElapsedSec(0);
    playingSceneIdRef.current = null;
    onSelectSceneIndex(Math.max(0, Math.min(project.scenes.length - 1, idx)));
  };

  // Desktop keyboard shortcuts: Space = Play/Pause, ArrowLeft/ArrowRight = Prev/Next scene
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setIsPlayingFlow((prev) => !prev);
      } else if (event.key === 'ArrowLeft' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (safeIdx > 0) {
          event.preventDefault();
          selectScene(safeIdx - 1);
        }
      } else if (event.key === 'ArrowRight' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (safeIdx < project.scenes.length - 1) {
          event.preventDefault();
          selectScene(safeIdx + 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeIdx, project.scenes.length]);

  const runExportOrShare = async (action: 'download' | 'share', capability: VideoCodecCapability) => {
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportProgress({
      active: true,
      label: action === 'share' ? 'Menyiapkan video untuk dibagikan...' : 'Merender Video MP4...',
      percent: 4,
    });

    try {
      const exported = await exportFullMergedVideo(
        project,
        '720p',
        capability,
        setExportProgress,
        controller.signal,
      );
      setLastExportedVideo(exported);
      onFullVideoGenerated(exported);

      if (action === 'download') {
        await triggerBlobDownload(exported.blob, exported.fileName);
        onNotify(
          'success',
          `${exported.fileName} berhasil diunduh!`,
          `Ukuran ${formatBytes(exported.sizeBytes)} • Tersimpan dengan suara, musik, gerakan & subtitle.`,
        );
      } else {
        const shared = await shareBlobNative(exported.blob, exported.fileName);
        if (!shared) {
          await triggerBlobDownload(exported.blob, exported.fileName);
          onNotify('info', 'Browser mengunduh video untuk dibagikan', exported.fileName);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onNotify('info', 'Pembuatan video dibatalkan');
      } else {
        onNotify(
          'error',
          'Gagal merender video',
          err instanceof Error ? err.message : undefined,
        );
      }
    } finally {
      exportAbortRef.current = null;
      setExportProgress({ active: false, label: '', percent: 0 });
    }
  };

  const handlePrimaryExportClick = (action: 'download' | 'share') => {
    if (action === 'share' && lastExportedVideo) {
      void shareBlobNative(lastExportedVideo.blob, lastExportedVideo.fileName).then((ok) => {
        if (!ok) {
          void triggerBlobDownload(lastExportedVideo.blob, lastExportedVideo.fileName);
        }
      });
      return;
    }

    if (!codecCapability.supported) {
      onNotify('error', 'Browser tidak mendukung ekspor video', codecCapability.reason);
      return;
    }
    if (codecCapability.requiresWebmConsent) {
      setPendingConsent({ action, capability: codecCapability });
      return;
    }
    void runExportOrShare(action, codecCapability);
  };

  const previewPanels = useMemo(() => {
    if (project.cutPanels.length > 0 && project.scenes.length === 0) {
      return project.cutPanels.map((p) => ({
        key: p.id,
        blobId: p.blobId,
        linkedSceneIdx: null as number | null,
      }));
    }
    return project.scenes.map((s, idx) => ({
      key: s.id,
      blobId: s.imageBlobId ?? project.cutPanels[idx]?.blobId ?? null,
      linkedSceneIdx: idx,
    }));
  }, [project.cutPanels, project.scenes]);

  if (!activeScene) {
    return null;
  }

  const ratioCss =
    project.aspectRatio === '9:16'
      ? '9 / 16'
      : project.aspectRatio === '1:1'
        ? '1 / 1'
        : '16 / 9';

  const voiceLabel =
    project.voicePreference.voiceName ||
    (activeScene.audioBlobId ? 'Suara Aktif' : 'Suara Otomatis');

  const toolItems: Array<{
    id: StudioToolTab;
    label: string;
    icon: React.ReactNode;
    dot?: boolean;
  }> = [
    { id: 'teks', label: 'Teks', icon: <Type size={17} /> },
    { id: 'suara', label: 'Suara', icon: <UserRoundCheck size={17} />, dot: Boolean(activeScene.audioBlobId) },
    { id: 'musik', label: 'Musik', icon: <Music size={17} />, dot: musicMood !== 'none' },
    { id: 'rasio', label: project.aspectRatio, icon: <Ratio size={17} /> },
    {
      id: 'kolase',
      label: `Kolase(${project.cutPanels.length || project.scenes.length})`,
      icon: <LayoutGrid size={17} />,
      dot: project.cutPanels.length > 0,
    },
    { id: 'gaya', label: 'Gaya', icon: <Palette size={17} /> },
  ];

  return (
    <div className="page-stack">
      <audio ref={voiceAudioElRef} preload="auto" />
      <audio ref={musicAudioElRef} loop preload="auto" />

      <div className="video-studio-split">
        {/* LEFT / CENTER COLUMN: PREVIEW STAGE + TRANSPORT + FILMSTRIP + SUMMARY */}
        <div className="video-studio-stage-col">
          {/* VIDEO PREVIEW CANVAS STAGE */}
          <div className="preview-stage-wrap">
            <div className="preview-overlay-top">
              <span className="preview-tag-dark">
                Gambar {safeIdx + 1}/{project.scenes.length} •{' '}
                {(activeScene.narrationText || project.name).slice(0, 26)}
              </span>
              <span className="preview-tag-blue">
                {getMotionLabel(activeScene.motionType, safeIdx + 1)}
              </span>
            </div>

            <div className="canvas-frame-box" style={{ border: 'none', padding: 0, borderRadius: 0 }}>
              <canvas
                ref={canvasRef}
                className={`studio-preview-canvas ${project.aspectRatio === '9:16' ? 'portrait' : 'landscape'}`}
                style={{
                  width: '100%',
                  maxWidth: '100%',
                  height: 'auto',
                  aspectRatio: ratioCss,
                  objectFit: 'contain',
                  display: 'block',
                }}
              />
            </div>
          </div>

          {/* PLAYBACK TRANSPORT CONTROLS */}
          <div className="playback-transport-row">
            <div className="transport-left-cluster">
              <button
                type="button"
                className="transport-arrow-btn"
                onClick={() => selectScene(safeIdx - 1)}
                disabled={safeIdx === 0}
                aria-label="Adegan sebelumnya"
                title="Adegan sebelumnya (←)"
              >
                <ChevronLeft size={18} />
              </button>

              <button
                type="button"
                className="transport-play-pill"
                onClick={() => setIsPlayingFlow((prev) => !prev)}
                title="Putar atau jeda pratinjau (Spasi)"
              >
                {isPlayingFlow ? <Pause size={15} /> : <Play size={15} />}
                <span>
                  {isPlayingFlow ? 'Jeda' : 'Putar Alur'} ({safeIdx + 1}/{project.scenes.length})
                </span>
              </button>

              <button
                type="button"
                className="transport-arrow-btn"
                onClick={() => selectScene(safeIdx + 1)}
                disabled={safeIdx >= project.scenes.length - 1}
                aria-label="Adegan berikutnya"
                title="Adegan berikutnya (→)"
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <span className="transport-voice-label">Suara: {voiceLabel}</span>
          </div>

          {/* PROGRESS BANNER FOR AI / TTS / EXPORT */}
          {(exportProgress.active || globalRenderProgress?.active || aiBusy || ttsBusy) && (
            <div className="alert-banner alert-info" style={{ flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                <span>
                  {exportProgress.active
                    ? exportProgress.label
                    : globalRenderProgress?.active
                      ? globalRenderProgress.label
                      : busyStatus}
                </span>
                {(exportProgress.active || globalRenderProgress?.active) && (
                  <strong>
                    {exportProgress.active
                      ? exportProgress.percent
                      : globalRenderProgress?.percent}
                    %
                  </strong>
                )}
              </div>
              {(exportProgress.active || globalRenderProgress?.active) && (
                <>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${
                          exportProgress.active
                            ? exportProgress.percent
                            : globalRenderProgress?.percent ?? 0
                        }%`,
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      if (exportProgress.active) {
                        exportAbortRef.current?.abort();
                      } else {
                        onCancelGlobalRender?.();
                      }
                    }}
                  >
                    Batalkan
                  </button>
                </>
              )}
            </div>
          )}

          {/* THUMBNAIL STRIP */}
          <div className="page-stack" style={{ gap: 6 }}>
            <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#4ade80', paddingInline: 2 }}>
              Daftar Adegan ({previewPanels.length})
            </span>

            <div className="thumb-strip">
              {previewPanels.map((item, idx) => (
                <ThumbnailTile
                  key={item.key}
                  index={idx}
                  blobId={item.blobId}
                  linkedSceneNumber={item.linkedSceneIdx !== null ? item.linkedSceneIdx + 1 : null}
                  active={item.linkedSceneIdx === safeIdx}
                  onClick={() => {
                    if (item.linkedSceneIdx !== null) {
                      selectScene(item.linkedSceneIdx);
                    } else {
                      setActiveTool('kolase');
                    }
                  }}
                />
              ))}
            </div>
          </div>

          {/* NARRATION SUMMARY CARD */}
          <div className="narration-summary-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#4ade80' }}>
                Teks Narasi • Adegan {safeIdx + 1}/{project.scenes.length}
              </span>
              <select
                aria-label="Pilih adegan"
                className="select-control"
                style={{
                  width: 'auto',
                  minHeight: 30,
                  padding: '2px 8px',
                  fontSize: '0.74rem',
                  borderRadius: 999,
                }}
                value={safeIdx}
                onChange={(e) => selectScene(Number(e.target.value))}
              >
                {project.scenes.map((sc, i) => (
                  <option key={sc.id} value={i}>
                    Adegan {i + 1} ({sc.audioBlobId ? 'Suara ✓' : 'Belum Suara'})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.45 }}>
              {activeScene.narrationText.trim() || 'Belum ada teks narasi.'}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                Musik: {getMusicMoodLabel(musicMood)} • {getMotionLabel(activeScene.motionType, safeIdx + 1)} • {project.aspectRatio}
              </span>

              {activeScene.audioBlobId && (
                <span className="badge badge-success">Suara Aktif ✓</span>
              )}
            </div>
          </div>

          {/* DOWNLOAD MP4 + SUBTITLE + SHARE ROW */}
          <div className="primary-action-strip">
            <button
              type="button"
              className="btn-download-mp4"
              disabled={exportProgress.active || aiBusy || ttsBusy}
              onClick={() => handlePrimaryExportClick('download')}
            >
              <Download size={17} />
              <span>{codecCapability.mp4Supported ? 'Download MP4' : 'Download Video'}</span>
            </button>

            <button
              type="button"
              className={`btn-subtitle-gold ${subtitleEnabled ? '' : 'off'}`}
              onClick={() => {
                onUpdateProject(
                  (prev) => ({
                    ...prev,
                    autoSubtitleEnabled: prev.autoSubtitleEnabled === false,
                  }),
                  true,
                );
                onNotify(
                  'info',
                  subtitleEnabled ? 'Subtitle disembunyikan' : 'Subtitle otomatis ditampilkan',
                );
              }}
            >
              <Captions size={17} />
              <span>{subtitleEnabled ? 'Subtitle Aktif' : 'Subtitle Mati'}</span>
            </button>

            <button
              type="button"
              className="btn-share-square"
              disabled={exportProgress.active || aiBusy || ttsBusy}
              onClick={() => handlePrimaryExportClick('share')}
              aria-label="Bagikan video"
            >
              <Share2 size={18} />
            </button>
          </div>
        </div>

        {/* RIGHT INSPECTOR COLUMN: 6-TAB TOOLBAR + ACTIVE TOOL DRAWER */}
        <aside className="video-studio-inspector-col" aria-label="Panel editor adegan">
          <div className="tool-icon-grid" role="tablist" aria-label="Alat Studio">
            {toolItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={activeTool === item.id}
                className={`tool-icon-btn ${activeTool === item.id ? 'active' : ''}`}
                onClick={() => setActiveTool(item.id)}
              >
                {item.dot && <span className="tool-active-dot" aria-hidden="true" />}
                {item.icon}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                  {item.label}
                </span>
              </button>
            ))}
          </div>

          <StudioToolDrawer
            activeTool={activeTool}
            project={project}
            scene={activeScene}
            sceneIndex={safeIdx}
            aiBusy={aiBusy}
            ttsBusy={ttsBusy}
            isSpeakingAudio={isSpeakingAudio}
            busyStatus={busyStatus}
            onUpdateProject={onUpdateProject}
            onUpdateScene={onUpdateScene}
            onRefreshMediaBytes={onRefreshMediaBytes}
            onNotify={onNotify}
            onGenerateGeminiText={onGenerateGeminiText}
            onSelectVoiceAndSpeak={onSelectVoiceAndSpeak}
            onStopVoiceAudio={onStopVoiceAudio}
            onSynthesizeSceneVoice={onSynthesizeSceneVoice}
            onSynthesizeAllVoices={onSynthesizeAllVoices}
            onCancelTts={onCancelTts}
            onSmartMatchImages={onSmartMatchImages}
            onFitDurations={onFitDurations}
          />
        </aside>
      </div>

      {pendingConsent && (
        <CodecConsentModal
          open
          capability={pendingConsent.capability}
          exportTitle="KisahLayar_Full_Video"
          onApprove={() => {
            const target = pendingConsent;
            setPendingConsent(null);
            void runExportOrShare(target.action, target.capability);
          }}
          onCancel={() => setPendingConsent(null)}
        />
      )}
    </div>
  );
};
