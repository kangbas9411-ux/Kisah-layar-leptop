import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  Layers,
  Move,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  AspectRatio,
  ExportedVideoFile,
  ExportProgressState,
  StudioProject,
  VideoResolution,
} from '../types/studio';
import { CodecConsentModal } from '../components/CodecConsentModal';
import { triggerBlobDownload } from '../services/downloadService';
import {
  checkVideoExportCapability,
  exportFullMergedVideo,
  exportSeparateSceneVideos,
  exportSingleSceneVideo,
  type VideoCodecCapability,
} from '../services/videoExportService';
import { formatBytes, formatDuration } from '../utils/format';
import { getMotionLabel, getPresetMotionEndpoints } from '../utils/motionMath';

interface EksporPageProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
  onFullVideoGenerated?: (video: ExportedVideoFile) => void;
  onSceneVideosGenerated?: (videos: ExportedVideoFile[]) => void;
}

type PendingExportTask =
  | { mode: 'full'; capability: VideoCodecCapability }
  | { mode: 'separate'; capability: VideoCodecCapability }
  | { mode: 'single'; sceneIndex: number; capability: VideoCodecCapability };

export const EksporPage: React.FC<EksporPageProps> = ({
  project,
  onUpdateProject,
  onNotify,
  onFullVideoGenerated,
  onSceneVideosGenerated,
}) => {
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [videoProgress, setVideoProgress] = useState<ExportProgressState>({
    active: false,
    label: '',
    percent: 0,
  });
  const [videoError, setVideoError] = useState<string | null>(null);
  const [fullVideoResult, setFullVideoResult] = useState<ExportedVideoFile | null>(null);
  const [separateResults, setSeparateResults] = useState<ExportedVideoFile[]>([]);
  const [pendingConsentTask, setPendingConsentTask] = useState<PendingExportTask | null>(null);
  const videoAbortRef = useRef<AbortController | null>(null);

  const codecCapability = useMemo(() => checkVideoExportCapability(), []);

  // Safe Blob URL for preview, revoked automatically
  const fullVideoPreviewUrl = useMemo(
    () => (fullVideoResult ? URL.createObjectURL(fullVideoResult.blob) : null),
    [fullVideoResult],
  );
  useEffect(() => {
    return () => {
      if (fullVideoPreviewUrl) URL.revokeObjectURL(fullVideoPreviewUrl);
    };
  }, [fullVideoPreviewUrl]);

  const executeVideoTask = async (task: PendingExportTask) => {
    const controller = new AbortController();
    videoAbortRef.current = controller;
    setVideoError(null);

    if (task.mode === 'full') {
      setFullVideoResult(null);
    } else if (task.mode === 'separate') {
      setSeparateResults([]);
    }

    setVideoProgress({
      active: true,
      label:
        task.mode === 'full'
          ? 'Memulai penggabungan Full Video...'
          : task.mode === 'separate'
            ? 'Memulai pembuatan seluruh Video Terpisah...'
            : `Merender video Adegan ${task.sceneIndex + 1}...`,
      percent: 2,
    });

    try {
      if (task.mode === 'full') {
        const file = await exportFullMergedVideo(
          project,
          resolution,
          task.capability,
          setVideoProgress,
          controller.signal,
        );
        setFullVideoResult(file);
        onFullVideoGenerated?.(file);
        onNotify(
          'success',
          'Full Video selesai dibuat!',
          `${file.fileName} (${formatBytes(file.sizeBytes)}) siap diunduh.`,
        );
      } else if (task.mode === 'separate') {
        const files = await exportSeparateSceneVideos(
          project,
          resolution,
          task.capability,
          setVideoProgress,
          controller.signal,
        );
        setSeparateResults(files);
        onSceneVideosGenerated?.(files);
        onNotify(
          'success',
          `${files.length} Video Terpisah selesai dibuat!`,
          'Pilih file adegan yang ingin diunduh di daftar hasil.',
        );
      } else {
        const file = await exportSingleSceneVideo(
          project,
          task.sceneIndex,
          resolution,
          task.capability,
          setVideoProgress,
          controller.signal,
        );
        setSeparateResults((prev) => {
          const filtered = prev.filter((item) => item.sceneNumber !== file.sceneNumber);
          const next = [...filtered, file].sort(
            (a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0),
          );
          onSceneVideosGenerated?.(next);
          return next;
        });
        onNotify(
          'success',
          `Video ${file.fileName} tersimpan di database`,
          `Ukuran ${formatBytes(file.sizeBytes)} • Klik Unduh di daftar hasil untuk simpan ke laptop.`,
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onNotify('info', 'Proses ekspor video dibatalkan');
      } else {
        const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat merender video.';
        setVideoError(msg);
        onNotify('error', 'Ekspor video gagal', msg);
      }
    } finally {
      videoAbortRef.current = null;
      setVideoProgress({ active: false, label: '', percent: 0 });
    }
  };

  const handleStartExport = (mode: 'full' | 'separate' | 'single', sceneIndex?: number) => {
    const cap = checkVideoExportCapability();
    if (!cap.supported) {
      setVideoError(cap.reason || 'Ekspor video tidak didukung browser ini.');
      onNotify('error', 'Ekspor video tidak didukung', cap.reason);
      return;
    }
    const task: PendingExportTask =
      mode === 'single'
        ? { mode: 'single', sceneIndex: sceneIndex ?? 0, capability: cap }
        : { mode, capability: cap };

    if (cap.requiresWebmConsent) {
      setPendingConsentTask(task);
      return;
    }
    void executeVideoTask(task);
  };

  const handleApplyAutoMotionAll = () => {
    onUpdateProject(
      (prev) => ({
        ...prev,
        scenes: prev.scenes.map((sc, idx) => {
          const preset = getPresetMotionEndpoints('auto', idx + 1);
          return {
            ...sc,
            motionType: 'auto',
            motionStartScale: preset.startScale,
            motionStartX: preset.startX,
            motionStartY: preset.startY,
            motionEndScale: preset.endScale,
            motionEndX: preset.endX,
            motionEndY: preset.endY,
          };
        }),
      }),
      true,
    );
    onNotify('success', 'Gerak gambar otomatis diterapkan ke seluruh adegan');
  };

  const totalDuration = project.scenes.reduce((acc, s) => acc + s.durationSec, 0);

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h1 className="card-title">EKSPOR VIDEO</h1>
            <p className="card-subtitle">
              Pilih salah satu metode ekspor: satu video gabungan utuh (Full Video) atau video terpisah per adegan. Semua gerakan gambar, transisi, audio narasi, dan subtitle ikut dirender ke dalam video.
            </p>
          </div>
          <span className="badge badge-cyan">
            {project.scenes.length} Adegan • Total {formatDuration(totalDuration)}
          </span>
        </div>

        <div className="grid-2" style={{ marginBottom: 14 }}>
          <div className="field-group">
            <label className="field-label" htmlFor="export-resolution">
              Kualitas Resolusi Video
            </label>
            <select
              id="export-resolution"
              className="select-control"
              value={resolution}
              onChange={(e) => setResolution(e.target.value as VideoResolution)}
            >
              <option value="720p">720p HD (Cepat &amp; stabil di semua laptop)</option>
              <option value="1080p">1080p Full HD (Resolusi tajam, file lebih besar)</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label">Rasio Video</label>
            <div className="row-wrap">
              {(['9:16', '16:9', '1:1'] as AspectRatio[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  className={`btn btn-sm ${project.aspectRatio === ratio ? 'btn-primary' : ''}`}
                  onClick={() => onUpdateProject((prev) => ({ ...prev, aspectRatio: ratio }), true)}
                >
                  {ratio}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className={`alert-banner ${codecCapability.mp4Supported ? 'alert-info' : 'alert-warning'}`}
          style={{ marginBottom: 14 }}
        >
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Deteksi Format MediaRecorder: </strong>
            {codecCapability.mp4Supported ? (
              <span>
                Browser mendukung MP4 langsung (<code>{codecCapability.mimeType}</code>).
              </span>
            ) : codecCapability.webmSupported ? (
              <span>
                Browser ini tidak mendukung codec MP4 pada MediaRecorder; sebelum ekspor dimulai, Anda akan diminta persetujuan untuk menggunakan format <strong>WebM</strong> (<code>{codecCapability.mimeType}</code>).
              </span>
            ) : (
              <span>{codecCapability.reason}</span>
            )}
          </div>
        </div>

        {videoProgress.active && (
          <div className="scene-card-item selected" style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
              <span>{videoProgress.label}</span>
              <strong>{videoProgress.percent}%</strong>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${videoProgress.percent}%` }} />
            </div>
            <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => videoAbortRef.current?.abort()}
              >
                <XCircle size={15} />
                <span>Batalkan Proses</span>
              </button>
            </div>
          </div>
        )}

        {videoError && (
          <div className="alert-banner alert-error" style={{ marginBottom: 14 }}>
            <XCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{videoError}</span>
          </div>
        )}

        <div className="grid-2">
          {/* PILIHAN 1 */}
          <div className="scene-card-item">
            <span className="badge badge-amber">PILIHAN 1</span>
            <h2 className="card-title">
              <Film size={19} />
              <span>FULL VIDEO GABUNGAN</span>
            </h2>
            <p className="card-subtitle">
              Menggabungkan seluruh adegan berurutan beserta gerakan gambar, transisi, audio narasi, subtitle, dan durasi menjadi satu file <code>KisahLayar_Full_Video</code> di database sebelum diunduh ke laptop.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={videoProgress.active || !codecCapability.supported}
              onClick={() => handleStartExport('full')}
            >
              <Film size={18} />
              <span>GENERATE FULL VIDEO</span>
            </button>

            {fullVideoResult && fullVideoPreviewUrl && (
              <div className="page-stack" style={{ marginTop: 10 }}>
                <div className="alert-banner alert-info">
                  <CheckCircle2 size={18} color="#10b981" style={{ flexShrink: 0 }} />
                  <span>
                    Tersimpan di database: <strong>{fullVideoResult.fileName}</strong> (
                    {formatBytes(fullVideoResult.sizeBytes)})
                  </span>
                </div>
                <video
                  controls
                  src={fullVideoPreviewUrl}
                  style={{ width: '100%', maxHeight: 320, borderRadius: 10, background: '#000' }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    triggerBlobDownload(fullVideoResult.blob, fullVideoResult.fileName)
                  }
                >
                  <Download size={17} />
                  <span>DOWNLOAD VIDEO ({fullVideoResult.fileName})</span>
                </button>
              </div>
            )}
          </div>

          {/* PILIHAN 2 */}
          <div className="scene-card-item">
            <span className="badge badge-cyan">PILIHAN 2</span>
            <h2 className="card-title">
              <Layers size={19} />
              <span>VIDEO TERPISAH PER ADEGAN</span>
            </h2>
            <p className="card-subtitle">
              Membuat file video terpisah untuk setiap adegan dan menyimpannya ke database terlebih dahulu. Klik Unduh pada daftar hasil untuk menyimpan ke folder Downloads laptop.
            </p>
            <button
              type="button"
              className="btn btn-cyan btn-lg"
              disabled={videoProgress.active || !codecCapability.supported}
              onClick={() => handleStartExport('separate')}
            >
              <Layers size={18} />
              <span>GENERATE VIDEO TERPISAH ({project.scenes.length} File)</span>
            </button>

            {/* Daftar generate per adegan tertentu */}
            <div className="page-stack" style={{ marginTop: 10 }}>
              <strong style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                Atau generate adegan tertentu ke database:
              </strong>
              {project.scenes.map((sc, idx) => (
                <div
                  key={sc.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 10px',
                    background: 'var(--bg-input)',
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>
                      Adegan {String(idx + 1).padStart(3, '0')} • {sc.durationSec.toFixed(1)} dtk
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      {getMotionLabel(sc.motionType, idx + 1)} • {sc.audioBlobId ? 'Audio ✓' : 'Tanpa audio'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={videoProgress.active || !codecCapability.supported}
                    onClick={() => handleStartExport('single', idx)}
                  >
                    <Film size={14} />
                    <span>Generate</span>
                  </button>
                </div>
              ))}
            </div>

            {separateResults.length > 0 && (
              <div className="page-stack" style={{ marginTop: 10 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <strong style={{ fontSize: '0.88rem' }}>
                    Daftar File Hasil Siap Unduh ({separateResults.length})
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      for (const item of separateResults) {
                        await triggerBlobDownload(item.blob, item.fileName);
                      }
                    }}
                  >
                    <Download size={14} />
                    <span>Unduh Semua</span>
                  </button>
                </div>

                {separateResults.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 10px',
                      background: 'var(--bg-surface)',
                      borderRadius: 10,
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: '0.84rem',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.fileName}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                        {formatBytes(item.sizeBytes)} • {item.durationSec.toFixed(1)} dtk
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => triggerBlobDownload(item.blob, item.fileName)}
                    >
                      <Download size={14} />
                      <span>Unduh</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* RINGKASAN GERAKAN GAMBAR ANTARADEGAN */}
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h2 className="card-title">
              <Move size={20} />
              <span>Ringkasan Gerakan Gambar, Audio &amp; Subtitle</span>
            </h2>
            <p className="card-subtitle">
              Pastikan setiap adegan memiliki animasi kamera, audio, dan subtitle sesuai keinginan sebelum proses ekspor video dimulai.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleApplyAutoMotionAll}>
            <Sparkles size={15} />
            <span>Variasi Gerak Otomatis Semua Adegan</span>
          </button>
        </div>

        <div className="grid-3">
          {project.scenes.map((sc, idx) => (
            <div key={sc.id} className="scene-card-item">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="badge badge-amber">Adegan {idx + 1}</span>
                <span className="badge">{sc.durationSec.toFixed(1)} dtk</span>
              </div>
              <div style={{ fontSize: '0.86rem', fontWeight: 700 }}>
                {getMotionLabel(sc.motionType, idx + 1)}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Kecepatan {sc.motionSpeed.toFixed(1)}× • Transisi {sc.transition}
              </div>
              <div className="row-wrap" style={{ fontSize: '0.76rem' }}>
                <span className={`badge ${sc.imageBlobId ? 'badge-success' : ''}`}>
                  {sc.imageBlobId ? 'Gambar ✓' : 'Tanpa Gambar'}
                </span>
                <span className={`badge ${sc.audioBlobId ? 'badge-success' : ''}`}>
                  {sc.audioBlobId ? 'Audio ✓' : 'Tanpa Audio'}
                </span>
                <span className={`badge ${(sc.subtitleText || sc.narrationText).trim() ? 'badge-success' : ''}`}>
                  {(sc.subtitleText || sc.narrationText).trim() ? 'Subtitle ✓' : 'Tanpa Subtitle'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {pendingConsentTask && (
        <CodecConsentModal
          open
          capability={pendingConsentTask.capability}
          exportTitle={
            pendingConsentTask.mode === 'full'
              ? 'Full Video (KisahLayar_Full_Video)'
              : pendingConsentTask.mode === 'separate'
                ? 'Video Terpisah Per Adegan'
                : `KisahLayar_Adegan_${String(pendingConsentTask.sceneIndex + 1).padStart(3, '0')}`
          }
          onApprove={() => {
            const task = pendingConsentTask;
            setPendingConsentTask(null);
            void executeVideoTask(task);
          }}
          onCancel={() => setPendingConsentTask(null)}
        />
      )}
    </div>
  );
};
