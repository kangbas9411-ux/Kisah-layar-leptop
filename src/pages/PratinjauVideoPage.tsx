import React, { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { ExportProgressState, StudioProject } from '../types/studio';
import { SceneCanvasPreview } from '../components/SceneCanvasPreview';
import { CodecConsentModal } from '../components/CodecConsentModal';
import { triggerBlobDownload } from '../services/downloadService';
import {
  checkVideoExportCapability,
  exportSingleSceneVideo,
  type VideoCodecCapability,
} from '../services/videoExportService';
import { formatBytes } from '../utils/format';
import { getMotionLabel } from '../utils/motionMath';

interface PratinjauVideoPageProps {
  project: StudioProject;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
}

export const PratinjauVideoPage: React.FC<PratinjauVideoPageProps> = ({ project, onNotify }) => {
  const [renderingSceneIndex, setRenderingSceneIndex] = useState<number | null>(null);
  const [progress, setProgress] = useState<ExportProgressState>({
    active: false,
    label: '',
    percent: 0,
  });
  const [pendingConsent, setPendingConsent] = useState<{
    sceneIndex: number;
    capability: VideoCodecCapability;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const startDownloadScene = async (sceneIndex: number, capability: VideoCodecCapability) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRenderingSceneIndex(sceneIndex);
    setProgress({
      active: true,
      label: `Merender video bergerak Adegan ${sceneIndex + 1}...`,
      percent: 5,
    });

    try {
      const exported = await exportSingleSceneVideo(
        project,
        sceneIndex,
        '720p',
        capability,
        setProgress,
        controller.signal,
      );
      await triggerBlobDownload(exported.blob, exported.fileName);
      onNotify(
        'success',
        `Video ${exported.fileName} berhasil diunduh`,
        `Ukuran ${formatBytes(exported.sizeBytes)}`,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onNotify('info', 'Ekspor adegan dibatalkan');
      } else {
        onNotify(
          'error',
          'Gagal merender video adegan',
          err instanceof Error ? err.message : undefined,
        );
      }
    } finally {
      abortRef.current = null;
      setRenderingSceneIndex(null);
      setProgress({ active: false, label: '', percent: 0 });
    }
  };

  const handleDownloadClick = (sceneIndex: number) => {
    const cap = checkVideoExportCapability();
    if (!cap.supported) {
      onNotify('error', 'Browser tidak mendukung ekspor video', cap.reason);
      return;
    }
    if (cap.requiresWebmConsent) {
      setPendingConsent({ sceneIndex, capability: cap });
      return;
    }
    void startDownloadScene(sceneIndex, cap);
  };

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h1 className="card-title">VIDEO PER ADEGAN</h1>
            <p className="card-subtitle">
              Setiap adegan menampilkan animasi gerakan gambar, audio narasi, transisi, dan subtitle secara langsung, dan dapat diunduh sebagai file video nyata.
            </p>
          </div>
          <span className="badge badge-amber">
            {project.scenes.length} Adegan • Rasio {project.aspectRatio}
          </span>
        </div>

        {progress.active && (
          <div className="alert-banner alert-info" style={{ flexDirection: 'column', marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
              <span>{progress.label}</span>
              <strong>{progress.percent}%</strong>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => abortRef.current?.abort()}
            >
              Batalkan
            </button>
          </div>
        )}

        <div className="grid-3">
          {project.scenes.map((scene, idx) => {
            const isRenderingThis = renderingSceneIndex === idx;
            return (
              <article key={scene.id} className="scene-card-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="badge badge-amber">
                    Adegan {String(idx + 1).padStart(3, '0')}
                  </span>
                  <span className="badge badge-cyan">
                    {getMotionLabel(scene.motionType, idx + 1)}
                  </span>
                  <span className="badge">{scene.durationSec.toFixed(1)} dtk</span>
                </div>

                <SceneCanvasPreview
                  scene={scene}
                  sceneNumber={idx + 1}
                  aspectRatio={project.aspectRatio}
                  defaultSubtitleStyle={project.defaultSubtitleStyle}
                  maxWidthPx={300}
                />

                <div
                  style={{
                    fontSize: '0.84rem',
                    color: 'var(--text-secondary)',
                    lineHeight: 1.45,
                    minHeight: 40,
                  }}
                >
                  {scene.narrationText || '(Tidak ada teks narasi)'}
                </div>

                <div className="row-wrap" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  <span>{scene.imageBlobId ? 'Gambar ✓' : 'Tanpa gambar'}</span>
                  <span>•</span>
                  <span>{scene.audioBlobId ? 'Audio ✓' : 'Tanpa audio'}</span>
                  <span>•</span>
                  <span>Kecepatan {scene.motionSpeed.toFixed(1)}×</span>
                </div>

                <button
                  type="button"
                  className="btn btn-cyan"
                  disabled={progress.active}
                  onClick={() => handleDownloadClick(idx)}
                >
                  <Download size={16} />
                  <span>
                    {isRenderingThis
                      ? `Merender ${progress.percent}%...`
                      : `DOWNLOAD VIDEO ADEGAN ${String(idx + 1).padStart(3, '0')}`}
                  </span>
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {pendingConsent && (
        <CodecConsentModal
          open
          capability={pendingConsent.capability}
          exportTitle={`KisahLayar_Adegan_${String(pendingConsent.sceneIndex + 1).padStart(3, '0')}`}
          onApprove={() => {
            const target = pendingConsent;
            setPendingConsent(null);
            void startDownloadScene(target.sceneIndex, target.capability);
          }}
          onCancel={() => setPendingConsent(null)}
        />
      )}
    </div>
  );
};
