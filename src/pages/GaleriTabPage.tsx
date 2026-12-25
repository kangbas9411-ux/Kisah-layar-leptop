import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AspectRatio,
  ExportedVideoFile,
  ExportProgressState,
  SocialPlatformId,
  StudioProject,
  ToastLevel,
  VideoResolution,
} from '../types/studio';
import { CodecConsentModal } from '../components/CodecConsentModal';
import { FacebookIcon, YouTubeIcon, YouTubeShortsIcon } from '../components/SocialIcons';
import { useMediaBlobUrl } from '../hooks/useBlobUrl';
import { shareBlobNative } from '../services/aiStudioBridge';
import { triggerBlobDownload } from '../services/downloadService';
import {
  checkVideoExportCapability,
  exportFullMergedVideo,
  exportSeparateSceneVideos,
  exportSingleSceneVideo,
  type VideoCodecCapability,
} from '../services/videoExportService';
import { formatBytes, formatDuration } from '../utils/format';

interface GaleriTabPageProps {
  project: StudioProject;
  generatedFullVideo: ExportedVideoFile | null;
  generatedSceneVideos: ExportedVideoFile[];
  generatedVideosByRatio: Partial<Record<AspectRatio, ExportedVideoFile>>;
  onFullVideoGenerated: (video: ExportedVideoFile, ratio?: AspectRatio) => void;
  onSceneVideosGenerated: (videos: ExportedVideoFile[]) => void;
  onUpsertSceneVideo: (video: ExportedVideoFile) => void;
  onDeleteFullVideo: () => void;
  onDeleteSceneVideo: (sceneNumber: number) => void;
  onOpenKirimWithPlatform: (platform: SocialPlatformId) => void;
  onNotify: (level: ToastLevel, title: string, detail?: string) => void;
}

type PendingGalleryTask =
  | { mode: 'all_separate'; capability: VideoCodecCapability }
  | { mode: 'full'; capability: VideoCodecCapability }
  | { mode: 'single'; sceneIndex: number; capability: VideoCodecCapability }
  | {
      mode: 'platform';
      targetPlatform: SocialPlatformId;
      platformLabel: string;
      ratio: AspectRatio;
      fileNamePrefix: string;
      capability: VideoCodecCapability;
    };

const SlimVideoThumbnail: React.FC<{
  blob: Blob;
  posterImageBlobId?: string | null;
  playing: boolean;
  onTogglePlay: () => void;
  label: string;
}> = ({ blob, posterImageBlobId, playing, onTogglePlay, label }) => {
  const posterState = useMediaBlobUrl(posterImageBlobId ?? null);
  const thumbUrl = useMemo(
    () => (posterState.url ? null : URL.createObjectURL(blob)),
    [blob, posterState.url],
  );
  useEffect(() => {
    return () => {
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    };
  }, [thumbUrl]);

  return (
    <button
      type="button"
      className="gallery-slim-thumb"
      onClick={onTogglePlay}
      aria-label={playing ? `Tutup pratinjau ${label}` : `Putar ${label}`}
    >
      {posterState.url ? (
        <img
          src={posterState.url}
          alt={label}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : thumbUrl ? (
        <video src={thumbUrl} muted playsInline preload="metadata" />
      ) : null}
      <span className="gallery-slim-play-badge">
        {playing ? <Pause size={15} /> : <Play size={15} />}
      </span>
    </button>
  );
};

const InlineSlimVideoPlayer: React.FC<{
  blob: Blob;
  posterImageBlobId?: string | null;
}> = ({ blob, posterImageBlobId }) => {
  const posterState = useMediaBlobUrl(posterImageBlobId ?? null);
  const videoUrl = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => {
    return () => URL.revokeObjectURL(videoUrl);
  }, [videoUrl]);

  return (
    <video
      controls
      autoPlay
      playsInline
      poster={posterState.url ?? undefined}
      src={videoUrl}
      style={{
        width: '100%',
        maxHeight: 240,
        borderRadius: 10,
        background: '#040807',
        display: 'block',
      }}
    />
  );
};

export const GaleriTabPage: React.FC<GaleriTabPageProps> = ({
  project,
  generatedFullVideo,
  generatedSceneVideos,
  generatedVideosByRatio,
  onFullVideoGenerated,
  onSceneVideosGenerated,
  onUpsertSceneVideo,
  onDeleteFullVideo,
  onDeleteSceneVideo,
  onOpenKirimWithPlatform,
  onNotify,
}) => {
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [progress, setProgress] = useState<ExportProgressState>({
    active: false,
    label: '',
    percent: 0,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConsent, setPendingConsent] = useState<PendingGalleryTask | null>(null);
  const [expandedPlayKey, setExpandedPlayKey] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [showMissingDrawer, setShowMissingDrawer] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const codecCapability = useMemo(() => checkVideoExportCapability(), []);

  const sceneVideoByNumber = useMemo(() => {
    const map = new Map<number, ExportedVideoFile>();
    for (const item of generatedSceneVideos) {
      if (item.sceneNumber) {
        map.set(item.sceneNumber, item);
      }
    }
    return map;
  }, [generatedSceneVideos]);

  const orderedGeneratedScenes = useMemo(
    () =>
      [...generatedSceneVideos].sort(
        (a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0),
      ),
    [generatedSceneVideos],
  );

  const ungeneratedSceneIndices = useMemo(
    () =>
      project.scenes
        .map((_, idx) => idx)
        .filter((idx) => !sceneVideoByNumber.has(idx + 1)),
    [project.scenes, sceneVideoByNumber],
  );

  const allScenesReady =
    project.scenes.length > 0 && ungeneratedSceneIndices.length === 0;

  const downloadAllSeparateFiles = async (files: ExportedVideoFile[]) => {
    const ordered = [...files].sort((a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0));
    for (const item of ordered) {
      await triggerBlobDownload(item.blob, item.fileName);
    }
  };

  const handleDownloadFile = async (file: ExportedVideoFile, customName?: string) => {
    try {
      const targetName = customName ?? file.fileName;
      await triggerBlobDownload(file.blob, targetName);
      onNotify('success', `Mengunduh ${targetName}`);
    } catch (err) {
      onNotify(
        'error',
        'Gagal mengunduh video',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const handleShareFile = async (file: ExportedVideoFile) => {
    try {
      const ok = await shareBlobNative(file.blob, file.fileName);
      if (!ok) {
        await triggerBlobDownload(file.blob, file.fileName);
        onNotify('info', 'Video disimpan ke perangkat', file.fileName);
      }
    } catch (err) {
      onNotify(
        'error',
        'Gagal membagikan video',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const runTask = async (task: PendingGalleryTask) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setErrorMsg(null);
    setProgress({
      active: true,
      label:
        task.mode === 'all_separate'
          ? `Membuat video terpisah (${project.scenes.length} adegan)...`
          : task.mode === 'full'
            ? 'Membuat Full Video...'
            : task.mode === 'platform'
              ? `Menyiapkan video ${task.platformLabel} (${task.ratio})...`
              : `Membuat video Adegan ${task.sceneIndex + 1}...`,
      percent: 4,
    });

    try {
      if (task.mode === 'all_separate') {
        const files = await exportSeparateSceneVideos(
          project,
          resolution,
          task.capability,
          setProgress,
          controller.signal,
          (sceneFile) => {
            onUpsertSceneVideo(sceneFile);
          },
        );
        onSceneVideosGenerated(files);
        onNotify(
          'success',
          `${files.length} video terpisah tersimpan di Galeri aplikasi!`,
          'Tekan Download pada video di bawah jika ingin menyimpannya ke folder Downloads laptop.',
        );
      } else if (task.mode === 'full') {
        const file = await exportFullMergedVideo(
          project,
          resolution,
          task.capability,
          setProgress,
          controller.signal,
        );
        onFullVideoGenerated(file, project.aspectRatio);
        onNotify(
          'success',
          'Video gabungan tersimpan di Galeri aplikasi!',
          `${formatBytes(file.sizeBytes)} • Tekan Download pada video di bawah untuk simpan ke folder Downloads laptop.`,
        );
      } else if (task.mode === 'platform') {
        const scopedProject: StudioProject = {
          ...project,
          aspectRatio: task.ratio,
        };
        const rawFile = await exportFullMergedVideo(
          scopedProject,
          resolution,
          task.capability,
          setProgress,
          controller.signal,
        );
        const namedFile: ExportedVideoFile = {
          ...rawFile,
          fileName: `${task.fileNamePrefix}.${rawFile.extension}`,
        };
        onFullVideoGenerated(namedFile, task.ratio);
        onNotify(
          'success',
          `Video ${task.platformLabel} tersimpan di database!`,
          `${formatBytes(namedFile.sizeBytes)} • Mengarahkan ke menu Kirim...`,
        );
        onOpenKirimWithPlatform(task.targetPlatform);
      } else {
        const file = await exportSingleSceneVideo(
          project,
          task.sceneIndex,
          resolution,
          task.capability,
          setProgress,
          controller.signal,
        );
        onUpsertSceneVideo(file);
        onNotify(
          'success',
          `${file.fileName} tersimpan di database`,
          `${formatBytes(file.sizeBytes)} • Klik ikon Download untuk simpan ke laptop.`,
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onNotify('info', 'Pembuatan video dibatalkan');
      } else {
        const msg = err instanceof Error ? err.message : 'Gagal memproses video.';
        setErrorMsg(msg);
        onNotify('error', 'Proses video gagal', msg);
      }
    } finally {
      abortRef.current = null;
      setProgress({ active: false, label: '', percent: 0 });
    }
  };

  const launchTask = (task: PendingGalleryTask) => {
    if (task.capability.requiresWebmConsent) {
      setPendingConsent(task);
      return;
    }
    void runTask(task);
  };

  const handlePlatformActionClick = (
    targetPlatform: SocialPlatformId,
    platformLabel: string,
    ratio: AspectRatio,
    fileNamePrefix: string,
  ) => {
    const cached =
      generatedVideosByRatio[ratio] ??
      (generatedFullVideo && project.aspectRatio === ratio ? generatedFullVideo : null);
    if (cached) {
      setErrorMsg(null);
      onNotify(
        'info',
        `Video ${platformLabel} sudah siap di database`,
        `Mengarahkan ke menu Kirim ${platformLabel}...`,
      );
      onOpenKirimWithPlatform(targetPlatform);
      return;
    }

    const cap = checkVideoExportCapability();
    if (!cap.supported) {
      setErrorMsg(cap.reason || 'Ekspor video tidak didukung browser ini.');
      onNotify('error', 'Ekspor video tidak didukung', cap.reason);
      return;
    }
    launchTask({
      mode: 'platform',
      targetPlatform,
      platformLabel,
      ratio,
      fileNamePrefix,
      capability: cap,
    });
  };

  const launchWithConsentCheck = (
    mode: 'all_separate' | 'full' | 'single',
    sceneIndex = 0,
  ) => {
    const cap = checkVideoExportCapability();
    if (!cap.supported) {
      setErrorMsg(cap.reason || 'Ekspor video tidak didukung browser ini.');
      onNotify('error', 'Ekspor video tidak didukung', cap.reason);
      return;
    }
    if (mode === 'single') {
      launchTask({ mode: 'single', sceneIndex, capability: cap });
    } else {
      launchTask({ mode, capability: cap });
    }
  };

  const handleCombinedGenerateClick = () => {
    launchWithConsentCheck('all_separate');
  };

  const handleFullVideoGenerateClick = () => {
    launchWithConsentCheck('full');
  };

  const handleDownloadAllScenesToPhone = async () => {
    if (orderedGeneratedScenes.length === 0) return;
    await downloadAllSeparateFiles(orderedGeneratedScenes);
    onNotify(
      'success',
      `Mengunduh ${orderedGeneratedScenes.length} video ke laptop`,
      'Semua video terpilih sedang diunduh ke folder Downloads browser Anda.',
    );
  };

  const totalDuration = project.scenes.reduce((acc, s) => acc + s.durationSec, 0);
  const totalGeneratedCount =
    orderedGeneratedScenes.length + (generatedFullVideo ? 1 : 0);

  const ytReady = Boolean(
    generatedVideosByRatio['16:9'] ||
      (generatedFullVideo && project.aspectRatio === '16:9'),
  );
  const shortsReady = Boolean(
    generatedVideosByRatio['9:16'] ||
      (generatedFullVideo && project.aspectRatio === '9:16'),
  );
  const fbReady = Boolean(
    generatedVideosByRatio['1:1'] ||
      (generatedFullVideo && project.aspectRatio === '1:1'),
  );

  return (
    <div className="page-stack">
      {/* HEADER & PLATFORM BERJAJAR */}
      <section className="studio-card page-stack" style={{ gap: 10 }}>
        <div className="studio-card-header" style={{ marginBottom: 0 }}>
          <h1 className="card-title">
            <Film size={19} color="#4ade80" />
            <span>Galeri Video</span>
          </h1>
          <span className="badge badge-success">
            {totalGeneratedCount} Di Database • {formatDuration(totalDuration)}
          </span>
        </div>

        {/* 3 PILIHAN BERJAJAR: YOUTUBE, YOUTUBE SHORTS, FACEBOOK (SIMPAN KE DB + KE KIRIM) */}
        <div className="gallery-platform-grid">
          <button
            type="button"
            className="gallery-platform-btn yt"
            disabled={progress.active || project.scenes.length === 0 || !codecCapability.supported}
            onClick={() =>
              handlePlatformActionClick(
                'youtube',
                'YouTube',
                '16:9',
                'KisahLayar_YouTube_16x9',
              )
            }
          >
            <YouTubeIcon size={20} />
            <span className="gallery-platform-title">YouTube</span>
            <span className="gallery-platform-sub">16:9 • {ytReady ? 'Siap' : 'Generate'}</span>
          </button>

          <button
            type="button"
            className="gallery-platform-btn shorts"
            disabled={progress.active || project.scenes.length === 0 || !codecCapability.supported}
            onClick={() =>
              handlePlatformActionClick(
                'youtube_shorts',
                'YouTube Shorts',
                '9:16',
                'KisahLayar_YouTube_Shorts_9x16',
              )
            }
          >
            <YouTubeShortsIcon size={20} />
            <span className="gallery-platform-title">YouTube Shorts</span>
            <span className="gallery-platform-sub">9:16 • {shortsReady ? 'Siap' : 'Generate'}</span>
          </button>

          <button
            type="button"
            className="gallery-platform-btn fb"
            disabled={progress.active || project.scenes.length === 0 || !codecCapability.supported}
            onClick={() =>
              handlePlatformActionClick(
                'facebook',
                'Facebook',
                '1:1',
                'KisahLayar_Facebook_1x1',
              )
            }
          >
            <FacebookIcon size={20} />
            <span className="gallery-platform-title">Facebook</span>
            <span className="gallery-platform-sub">1:1 • {fbReady ? 'Siap' : 'Generate'}</span>
          </button>
        </div>

        <div className="grid-2" style={{ gap: 8 }}>
          <div className="field-group">
            <label className="field-label" htmlFor="galeri-res-select">
              Resolusi
            </label>
            <select
              id="galeri-res-select"
              className="select-control"
              value={resolution}
              onChange={(e) => setResolution(e.target.value as VideoResolution)}
            >
              <option value="720p">720p HD</option>
              <option value="1080p">1080p Full HD</option>
            </select>
          </div>

          <div className="field-group">
            <span className="field-label">Format Aktif</span>
            <div className="row-wrap" style={{ minHeight: 42 }}>
              <span className="badge badge-cyan">{project.aspectRatio}</span>
              <span className="badge">{codecCapability.mp4Supported ? 'MP4' : 'WEBM'}</span>
              <span className="badge">{project.scenes.length} Adegan</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={progress.active || project.scenes.length === 0 || !codecCapability.supported}
          onClick={handleCombinedGenerateClick}
        >
          <Layers size={18} />
          <span>
            {allScenesReady
              ? `Generate Ulang Semua Adegan (${project.scenes.length})`
              : `Generate Semua Adegan (${project.scenes.length})`}
          </span>
        </button>

        <button
          type="button"
          className="btn btn-cyan btn-lg"
          style={{ width: '100%' }}
          disabled={progress.active || project.scenes.length === 0 || !codecCapability.supported}
          onClick={handleFullVideoGenerateClick}
        >
          <Film size={18} />
          <span>Generate Jadi Satu Video</span>
        </button>

        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
          Hasil generate otomatis masuk ke <strong>Hasil Video</strong> di bawah (hanya di galeri aplikasi). Video baru terunduh ke folder Downloads laptop setelah Anda menekan tombol <strong>Download</strong>.
        </div>

        {progress.active && (
          <div className="scene-card-item selected">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
              <span>{progress.label}</span>
              <strong>{progress.percent}%</strong>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => abortRef.current?.abort()}
              >
                <XCircle size={14} />
                <span>Batalkan</span>
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="alert-banner alert-error">
            <XCircle size={18} style={{ flexShrink: 0 }} />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* ISI VIDEO YANG SUDAH DIGENERATE (TAMPILAN TIPIS) */}
      <section className="studio-card page-stack" style={{ gap: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <h2 className="card-title" style={{ fontSize: '0.96rem' }}>
            <Layers size={17} color="#22d3ee" />
            <span>Hasil Video ({totalGeneratedCount})</span>
            {totalGeneratedCount > 0 && (
              <span className="badge badge-success" style={{ fontSize: '0.68rem', padding: '2px 7px' }}>
                Tersimpan Permanen
              </span>
            )}
          </h2>

          <div className="row-wrap" style={{ gap: 6 }}>
            {orderedGeneratedScenes.length > 1 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ minHeight: 34, fontSize: '0.74rem' }}
                disabled={progress.active}
                onClick={() => void handleDownloadAllScenesToPhone()}
              >
                <Download size={13} />
                <span>Download Semua ({orderedGeneratedScenes.length})</span>
              </button>
            )}
            {ungeneratedSceneIndices.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ minHeight: 34, fontSize: '0.74rem' }}
                onClick={() => setShowMissingDrawer((prev) => !prev)}
              >
                <span>Generate Satuan ({ungeneratedSceneIndices.length})</span>
                {showMissingDrawer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>
        </div>

        {totalGeneratedCount === 0 ? (
          <div className="alert-banner alert-info">
            <span>Belum ada video yang digenerate.</span>
          </div>
        ) : (
          <div className="gallery-slim-list">
            {generatedFullVideo && (
              <article className="gallery-slim-item full">
                <div className="gallery-slim-row">
                  <SlimVideoThumbnail
                    blob={generatedFullVideo.blob}
                    posterImageBlobId={project.scenes[0]?.imageBlobId}
                    playing={expandedPlayKey === 'full'}
                    onTogglePlay={() =>
                      setExpandedPlayKey((prev) => (prev === 'full' ? null : 'full'))
                    }
                    label="Full Video Jadi Satu"
                  />

                  <div className="gallery-slim-info">
                    <div className="gallery-slim-title">
                      <CheckCircle2 size={14} color="#4ade80" style={{ flexShrink: 0 }} />
                      <span>Full Video (Jadi Satu)</span>
                    </div>
                    <div className="gallery-slim-meta">
                      {generatedFullVideo.fileName} • {formatBytes(generatedFullVideo.sizeBytes)} •{' '}
                      {generatedFullVideo.durationSec.toFixed(1)}d
                    </div>
                  </div>

                  <div className="gallery-slim-actions">
                    <button
                      type="button"
                      className="btn btn-primary gallery-icon-btn"
                      onClick={() => void handleDownloadFile(generatedFullVideo)}
                      aria-label={`Download ${generatedFullVideo.fileName}`}
                    >
                      <Download size={16} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-cyan gallery-icon-btn"
                      onClick={() =>
                        onOpenKirimWithPlatform(
                          project.aspectRatio === '9:16' ? 'youtube_shorts' : 'youtube',
                        )
                      }
                      aria-label="Kirim ke YouTube atau Facebook"
                    >
                      <Send size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn gallery-icon-btn"
                      onClick={() => void handleShareFile(generatedFullVideo)}
                      aria-label="Bagikan Full Video"
                    >
                      <Share2 size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost gallery-icon-btn"
                      disabled={progress.active}
                      onClick={() => launchWithConsentCheck('full')}
                      aria-label="Render Ulang Full Video"
                    >
                      <RefreshCw size={15} />
                    </button>
                    <button
                      type="button"
                      className={`btn gallery-icon-btn ${confirmDeleteKey === 'full' ? 'btn-danger' : 'btn-ghost'}`}
                      disabled={progress.active}
                      onClick={() => {
                        if (confirmDeleteKey === 'full') {
                          setConfirmDeleteKey(null);
                          if (expandedPlayKey === 'full') setExpandedPlayKey(null);
                          onDeleteFullVideo();
                          onNotify('info', 'Full Video dihapus dari Galeri');
                        } else {
                          setConfirmDeleteKey('full');
                          window.setTimeout(() => {
                            setConfirmDeleteKey((cur) => (cur === 'full' ? null : cur));
                          }, 3000);
                        }
                      }}
                      aria-label={confirmDeleteKey === 'full' ? 'Konfirmasi hapus Full Video' : 'Hapus Full Video'}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {expandedPlayKey === 'full' && (
                  <InlineSlimVideoPlayer
                    blob={generatedFullVideo.blob}
                    posterImageBlobId={project.scenes[0]?.imageBlobId}
                  />
                )}
              </article>
            )}

            {orderedGeneratedScenes.map((item) => {
              const sceneNum = item.sceneNumber ?? 1;
              const sceneObj = project.scenes[sceneNum - 1];
              const rowKey = `scene_${sceneNum}`;
              const isPlaying = expandedPlayKey === rowKey;

              return (
                <article key={item.id} className="gallery-slim-item">
                  <div className="gallery-slim-row">
                    <SlimVideoThumbnail
                      blob={item.blob}
                      posterImageBlobId={sceneObj?.imageBlobId}
                      playing={isPlaying}
                      onTogglePlay={() =>
                        setExpandedPlayKey((prev) => (prev === rowKey ? null : rowKey))
                      }
                      label={`Adegan ${String(sceneNum).padStart(3, '0')}`}
                    />

                    <div className="gallery-slim-info">
                      <div className="gallery-slim-title">
                        <span className="badge badge-amber" style={{ padding: '1px 7px', fontSize: '0.68rem' }}>
                          Adegan {String(sceneNum).padStart(3, '0')}
                        </span>
                        <span style={{ fontSize: '0.72rem', color: '#4ade80', fontWeight: 700 }}>
                          {formatBytes(item.sizeBytes)} • {item.durationSec.toFixed(1)}d
                        </span>
                      </div>
                      <div className="gallery-slim-meta">
                        {sceneObj?.narrationText?.trim() || item.fileName}
                      </div>
                    </div>

                    <div className="gallery-slim-actions">
                      <button
                        type="button"
                        className="btn btn-primary gallery-icon-btn"
                        onClick={() => void handleDownloadFile(item)}
                        aria-label={`Download Adegan ${sceneNum}`}
                      >
                        <Download size={16} />
                      </button>
                      <button
                        type="button"
                        className="btn gallery-icon-btn"
                        onClick={() => void handleShareFile(item)}
                        aria-label={`Bagikan video adegan ${sceneNum}`}
                      >
                        <Share2 size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost gallery-icon-btn"
                        disabled={progress.active}
                        onClick={() => launchWithConsentCheck('single', sceneNum - 1)}
                        aria-label={`Render ulang adegan ${sceneNum}`}
                      >
                        <RefreshCw size={15} />
                      </button>
                      <button
                        type="button"
                        className={`btn gallery-icon-btn ${confirmDeleteKey === rowKey ? 'btn-danger' : 'btn-ghost'}`}
                        disabled={progress.active}
                        onClick={() => {
                          if (confirmDeleteKey === rowKey) {
                            setConfirmDeleteKey(null);
                            if (expandedPlayKey === rowKey) setExpandedPlayKey(null);
                            onDeleteSceneVideo(sceneNum);
                            onNotify('info', `Video Adegan ${String(sceneNum).padStart(3, '0')} dihapus`);
                          } else {
                            setConfirmDeleteKey(rowKey);
                            window.setTimeout(() => {
                              setConfirmDeleteKey((cur) => (cur === rowKey ? null : cur));
                            }, 3000);
                          }
                        }}
                        aria-label={
                          confirmDeleteKey === rowKey
                            ? `Konfirmasi hapus video adegan ${sceneNum}`
                            : `Hapus video adegan ${sceneNum}`
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {isPlaying && (
                    <InlineSlimVideoPlayer
                      blob={item.blob}
                      posterImageBlobId={sceneObj?.imageBlobId}
                    />
                  )}
                </article>
              );
            })}
          </div>
        )}

        {showMissingDrawer && ungeneratedSceneIndices.length > 0 && (
          <div className="page-stack" style={{ gap: 6, marginTop: 4 }}>
            <div className="divider" />
            <div className="row-wrap" style={{ gap: 6 }}>
              {ungeneratedSceneIndices.map((idx) => (
                <button
                  key={project.scenes[idx].id}
                  type="button"
                  className="btn btn-sm btn-cyan"
                  disabled={progress.active || !codecCapability.supported}
                  onClick={() => launchWithConsentCheck('single', idx)}
                >
                  <Film size={13} />
                  <span>Adegan {String(idx + 1).padStart(3, '0')}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {pendingConsent && (
        <CodecConsentModal
          open
          capability={pendingConsent.capability}
          exportTitle={
            pendingConsent.mode === 'full'
              ? 'Full Video'
              : pendingConsent.mode === 'all_separate'
                ? 'Semua Video Per Adegan'
                : pendingConsent.mode === 'platform'
                  ? `Video ${pendingConsent.platformLabel}`
                  : `Adegan ${String(pendingConsent.sceneIndex + 1).padStart(3, '0')}`
          }
          onApprove={() => {
            const target = pendingConsent;
            setPendingConsent(null);
            void runTask(target);
          }}
          onCancel={() => setPendingConsent(null)}
        />
      )}
    </div>
  );
};
