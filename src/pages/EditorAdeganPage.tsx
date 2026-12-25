import React, { useRef, useState } from 'react';
import { Download, ImagePlus, Move, RotateCcw, Sparkles, Volume2 } from 'lucide-react';
import type {
  AspectRatio,
  ExportedVideoFile,
  ExportProgressState,
  MotionType,
  StudioProject,
  TransitionType,
} from '../types/studio';
import { SceneCanvasPreview } from '../components/SceneCanvasPreview';
import { CodecConsentModal } from '../components/CodecConsentModal';
import { validateImageFile } from '../services/collageService';
import { triggerBlobDownload } from '../services/downloadService';
import { saveMediaBlobToDb } from '../services/projectDb';
import {
  checkVideoExportCapability,
  exportSingleSceneVideo,
  type VideoCodecCapability,
} from '../services/videoExportService';
import { createId, formatBytes } from '../utils/format';
import {
  getMotionLabel,
  getPresetMotionEndpoints,
  MOTION_OPTIONS,
} from '../utils/motionMath';

interface EditorAdeganPageProps {
  project: StudioProject;
  selectedSceneIndex: number;
  onSelectSceneIndex: (index: number) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onUpdateScene: (
    sceneId: string,
    updater: (sc: StudioProject['scenes'][number]) => StudioProject['scenes'][number],
    immediate?: boolean,
  ) => void;
  onRefreshMediaBytes: (projectId: string) => Promise<void>;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
  onGoToSubtitleTab: () => void;
  onGoToAudioTab: () => void;
}

export const EditorAdeganPage: React.FC<EditorAdeganPageProps> = ({
  project,
  selectedSceneIndex,
  onSelectSceneIndex,
  onUpdateProject,
  onUpdateScene,
  onRefreshMediaBytes,
  onNotify,
  onGoToSubtitleTab,
  onGoToAudioTab,
}) => {
  const safeIdx = Math.min(selectedSceneIndex, Math.max(0, project.scenes.length - 1));
  const scene = project.scenes[safeIdx];
  const fileUploadRef = useRef<HTMLInputElement>(null);

  const [exportProgress, setExportProgress] = useState<ExportProgressState>({
    active: false,
    label: '',
    percent: 0,
  });
  const [exportedSceneFile, setExportedSceneFile] = useState<ExportedVideoFile | null>(null);
  const [pendingConsentCap, setPendingConsentCap] = useState<VideoCodecCapability | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  if (!scene) {
    return (
      <div className="studio-card">
        <p>Belum ada adegan. Tambahkan adegan pada tab Cerita terlebih dahulu.</p>
      </div>
    );
  }

  const runSceneExport = async (capability: VideoCodecCapability) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setExportedSceneFile(null);
    setExportProgress({
      active: true,
      label: `Merender video bergerak Adegan ${safeIdx + 1}...`,
      percent: 5,
    });

    try {
      const file = await exportSingleSceneVideo(
        project,
        safeIdx,
        '720p',
        capability,
        setExportProgress,
        controller.signal,
      );
      setExportedSceneFile(file);
      await triggerBlobDownload(file.blob, file.fileName);
      onNotify(
        'success',
        `Video ${file.fileName} selesai dibuat`,
        `Ukuran ${formatBytes(file.sizeBytes)}`,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onNotify('info', 'Ekspor adegan dibatalkan');
      } else {
        onNotify(
          'error',
          'Gagal mengekspor video adegan',
          err instanceof Error ? err.message : undefined,
        );
      }
    } finally {
      abortRef.current = null;
      setExportProgress({ active: false, label: '', percent: 0 });
    }
  };

  const handleRequestDownloadSceneVideo = () => {
    const cap = checkVideoExportCapability();
    if (!cap.supported) {
      onNotify('error', 'Ekspor video tidak didukung browser ini', cap.reason);
      return;
    }
    if (cap.requiresWebmConsent) {
      setPendingConsentCap(cap);
      return;
    }
    void runSceneExport(cap);
  };

  const handleManualImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      onNotify('error', 'File gambar tidak valid', err);
      return;
    }
    const blobId = createId('sceneimg');
    await saveMediaBlobToDb({
      id: blobId,
      projectId: project.id,
      kind: 'scene_image',
      mimeType: file.type || 'image/jpeg',
      name: file.name,
      size: file.size,
      blob: file,
      createdAt: Date.now(),
    });
    onUpdateScene(
      scene.id,
      (sc) => ({
        ...sc,
        imageBlobId: blobId,
        imageName: `${file.name} (${formatBytes(file.size)})`,
      }),
      true,
    );
    await onRefreshMediaBytes(project.id);
    onNotify('success', 'Gambar adegan diperbarui', file.name);
  };

  const handleMotionTypeChange = (nextType: MotionType) => {
    const preset = getPresetMotionEndpoints(nextType, safeIdx + 1);
    onUpdateScene(
      scene.id,
      (sc) => ({
        ...sc,
        motionType: nextType,
        motionStartScale: preset.startScale,
        motionStartX: preset.startX,
        motionStartY: preset.startY,
        motionEndScale: preset.endScale,
        motionEndX: preset.endX,
        motionEndY: preset.endY,
      }),
      true,
    );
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
    onNotify(
      'success',
      'Gerak otomatis dengan variasi antaradegan diterapkan',
      'Setiap adegan kini memiliki animasi kamera yang berbeda-beda.',
    );
  };

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header" style={{ marginBottom: 10 }}>
          <div>
            <h1 className="card-title">Editor Setiap Adegan</h1>
            <p className="card-subtitle">
              Atur gambar, animasi gerakan kamera, durasi, transisi, volume audio, rasio layar, dan subtitle per adegan.
            </p>
          </div>
          <div className="row-wrap">
            {(['9:16', '16:9', '1:1'] as AspectRatio[]).map((ratio) => (
              <button
                key={ratio}
                type="button"
                className={`btn btn-sm ${project.aspectRatio === ratio ? 'btn-primary' : ''}`}
                onClick={() => onUpdateProject((prev) => ({ ...prev, aspectRatio: ratio }), true)}
              >
                Rasio {ratio}
              </button>
            ))}
          </div>
        </div>

        <div className="scene-chip-row" aria-label="Pilih Adegan">
          {project.scenes.map((sc, idx) => (
            <button
              key={sc.id}
              type="button"
              className={`scene-chip ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => {
                onSelectSceneIndex(idx);
                setExportedSceneFile(null);
              }}
            >
              Adegan {idx + 1} {sc.imageBlobId ? '🖼' : ''} {sc.audioBlobId ? '🔊' : ''}
            </button>
          ))}
        </div>
      </section>

      <div className="grid-2">
        <section className="studio-card">
          <div className="studio-card-header">
            <div>
              <h2 className="card-title">
                <span>Pratinjau Video Bergerak — Adegan {safeIdx + 1}</span>
              </h2>
              <p className="card-subtitle">
                Gerakan aktif: <strong>{getMotionLabel(scene.motionType, safeIdx + 1)}</strong>
              </p>
            </div>
            <span className="badge badge-amber">{project.aspectRatio}</span>
          </div>

          <SceneCanvasPreview
            scene={scene}
            sceneNumber={safeIdx + 1}
            aspectRatio={project.aspectRatio}
            defaultSubtitleStyle={project.defaultSubtitleStyle}
            maxWidthPx={380}
          />

          <div className="divider" />

          {exportProgress.active && (
            <div className="page-stack" style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
                <span>{exportProgress.label}</span>
                <strong>{exportProgress.percent}%</strong>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${exportProgress.percent}%` }} />
              </div>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => abortRef.current?.abort()}
              >
                Batalkan Render
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn btn-cyan btn-lg"
            style={{ width: '100%' }}
            disabled={exportProgress.active}
            onClick={handleRequestDownloadSceneVideo}
          >
            <Download size={18} />
            <span>DOWNLOAD VIDEO ADEGAN {String(safeIdx + 1).padStart(3, '0')}</span>
          </button>

          {exportedSceneFile && (
            <div
              className="alert-banner alert-info"
              style={{ marginTop: 10, justifyContent: 'space-between', alignItems: 'center' }}
            >
              <span>
                File siap: <strong>{exportedSceneFile.fileName}</strong> (
                {formatBytes(exportedSceneFile.sizeBytes)})
              </span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => triggerBlobDownload(exportedSceneFile.blob, exportedSceneFile.fileName)}
              >
                Unduh Ulang
              </button>
            </div>
          )}
        </section>

        <section className="studio-card">
          <div className="studio-card-header">
            <h2 className="card-title">Pengaturan Gerakan &amp; Adegan {safeIdx + 1}</h2>
            <button type="button" className="btn btn-sm" onClick={handleApplyAutoMotionAll}>
              <Sparkles size={14} />
              <span>Gerak Otomatis Semua</span>
            </button>
          </div>

          <div className="page-stack">
            {/* GERAKAN GAMBAR */}
            <div className="scene-card-item selected">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-amber">
                  <Move size={13} />
                  <span>GERAKAN GAMBAR (ANIMASI VIDEO)</span>
                </span>
                {scene.motionType !== 'auto' && scene.motionType !== 'none' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => handleMotionTypeChange(scene.motionType)}
                  >
                    <RotateCcw size={13} />
                    <span>Reset Titik</span>
                  </button>
                )}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="scene-motion-type">
                  Jenis Gerakan Kamera
                </label>
                <select
                  id="scene-motion-type"
                  className="select-control"
                  value={scene.motionType}
                  onChange={(e) => handleMotionTypeChange(e.target.value as MotionType)}
                >
                  {MOTION_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  {MOTION_OPTIONS.find((o) => o.id === scene.motionType)?.description}
                </span>
              </div>

              {scene.motionType !== 'none' && (
                <div className="field-group">
                  <label className="field-label">
                    <span>Kecepatan Gerakan</span>
                    <strong>{scene.motionSpeed.toFixed(2)}×</strong>
                  </label>
                  <input
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.05}
                    className="range-control"
                    value={scene.motionSpeed}
                    onChange={(e) =>
                      onUpdateScene(scene.id, (sc) => ({
                        ...sc,
                        motionSpeed: Number(e.target.value),
                      }))
                    }
                  />
                </div>
              )}

              {scene.motionType !== 'none' && scene.motionType !== 'auto' && (
                <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field-group">
                    <label className="field-label">
                      <span>Skala Titik Awal</span>
                      <strong>{scene.motionStartScale.toFixed(2)}×</strong>
                    </label>
                    <input
                      type="range"
                      min={0.9}
                      max={1.8}
                      step={0.02}
                      className="range-control"
                      value={scene.motionStartScale}
                      onChange={(e) =>
                        onUpdateScene(scene.id, (sc) => ({
                          ...sc,
                          motionStartScale: Number(e.target.value),
                        }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label">
                      <span>Skala Titik Akhir</span>
                      <strong>{scene.motionEndScale.toFixed(2)}×</strong>
                    </label>
                    <input
                      type="range"
                      min={0.9}
                      max={1.8}
                      step={0.02}
                      className="range-control"
                      value={scene.motionEndScale}
                      onChange={(e) =>
                        onUpdateScene(scene.id, (sc) => ({
                          ...sc,
                          motionEndScale: Number(e.target.value),
                        }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label">
                      <span>Titik Awal X</span>
                      <strong>{scene.motionStartX}%</strong>
                    </label>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      className="range-control"
                      value={scene.motionStartX}
                      onChange={(e) =>
                        onUpdateScene(scene.id, (sc) => ({
                          ...sc,
                          motionStartX: Number(e.target.value),
                        }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label">
                      <span>Titik Akhir X</span>
                      <strong>{scene.motionEndX}%</strong>
                    </label>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      className="range-control"
                      value={scene.motionEndX}
                      onChange={(e) =>
                        onUpdateScene(scene.id, (sc) => ({
                          ...sc,
                          motionEndX: Number(e.target.value),
                        }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label">
                      <span>Titik Awal Y</span>
                      <strong>{scene.motionStartY}%</strong>
                    </label>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      className="range-control"
                      value={scene.motionStartY}
                      onChange={(e) =>
                        onUpdateScene(scene.id, (sc) => ({
                          ...sc,
                          motionStartY: Number(e.target.value),
                        }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label">
                      <span>Titik Akhir Y</span>
                      <strong>{scene.motionEndY}%</strong>
                    </label>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      className="range-control"
                      value={scene.motionEndY}
                      onChange={(e) =>
                        onUpdateScene(scene.id, (sc) => ({
                          ...sc,
                          motionEndY: Number(e.target.value),
                        }))
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="field-group">
              <label className="field-label">Gambar Adegan</label>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => fileUploadRef.current?.click()}
                >
                  <ImagePlus size={15} />
                  <span>Unggah Gambar dari Galeri</span>
                </button>
                {project.cutPanels.length > 0 && (
                  <select
                    className="select-control"
                    style={{ flex: 1, minWidth: 160 }}
                    value={
                      project.cutPanels.find((p) => p.blobId === scene.imageBlobId)?.blobId ?? ''
                    }
                    onChange={(e) => {
                      const panelIdx = project.cutPanels.findIndex((p) => p.blobId === e.target.value);
                      if (panelIdx >= 0) {
                        onUpdateScene(
                          scene.id,
                          (sc) => ({
                            ...sc,
                            imageBlobId: e.target.value,
                            imageName: `Panel Kolase #${panelIdx + 1}`,
                          }),
                          true,
                        );
                      }
                    }}
                  >
                    <option value="">-- Pilih dari Panel Kolase --</option>
                    {project.cutPanels.map((p, i) => (
                      <option key={p.id} value={p.blobId}>
                        Panel #{i + 1} ({p.width}×{p.height})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <input
                ref={fileUploadRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleManualImageUpload}
              />
              {scene.imageName && (
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  Aktif: {scene.imageName}
                </span>
              )}
            </div>

            <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field-group">
                <label className="field-label">Mode Pas Gambar</label>
                <select
                  className="select-control"
                  value={scene.imageFit}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      imageFit: e.target.value as 'cover' | 'contain',
                    }))
                  }
                >
                  <option value="cover">Penuhi Bingkai (Cover)</option>
                  <option value="contain">Utuh Tanpa Potong (Contain)</option>
                </select>
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Skala Dasar Gambar</span>
                  <strong>{scene.imageScale.toFixed(2)}×</strong>
                </label>
                <input
                  type="range"
                  min={0.6}
                  max={2.4}
                  step={0.05}
                  className="range-control"
                  value={scene.imageScale}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      imageScale: Number(e.target.value),
                    }))
                  }
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Geser Dasar X</span>
                  <strong>{scene.imageOffsetX}%</strong>
                </label>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  className="range-control"
                  value={scene.imageOffsetX}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      imageOffsetX: Number(e.target.value),
                    }))
                  }
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Geser Dasar Y</span>
                  <strong>{scene.imageOffsetY}%</strong>
                </label>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  className="range-control"
                  value={scene.imageOffsetY}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      imageOffsetY: Number(e.target.value),
                    }))
                  }
                />
              </div>
            </div>

            <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field-group">
                <label className="field-label">
                  <span>Durasi Adegan</span>
                  <strong>{scene.durationSec.toFixed(1)} dtk</strong>
                </label>
                <input
                  type="range"
                  min={1}
                  max={30}
                  step={0.5}
                  className="range-control"
                  value={scene.durationSec}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      durationSec: Number(e.target.value),
                    }))
                  }
                />
                {scene.audioDurationSec && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      onUpdateScene(scene.id, (sc) => ({
                        ...sc,
                        durationSec: Math.max(1, Number((sc.audioDurationSec ?? 4).toFixed(1))),
                      }))
                    }
                  >
                    Samakan dengan Audio ({scene.audioDurationSec.toFixed(1)} dtk)
                  </button>
                )}
              </div>

              <div className="field-group">
                <label className="field-label">Efek Transisi Masuk/Keluar</label>
                <select
                  className="select-control"
                  value={scene.transition}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      transition: e.target.value as TransitionType,
                    }))
                  }
                >
                  <option value="fade">Transisi Memudar (Fade)</option>
                  <option value="zoom_in">Transisi Zoom Masuk</option>
                  <option value="zoom_out">Transisi Zoom Keluar</option>
                  <option value="none">Tanpa Transisi</option>
                </select>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="scene-narration">
                Teks Narasi Adegan
              </label>
              <textarea
                id="scene-narration"
                className="textarea-control"
                style={{ minHeight: 74 }}
                value={scene.narrationText}
                onChange={(e) =>
                  onUpdateScene(scene.id, (sc) => ({ ...sc, narrationText: e.target.value }))
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="scene-subtitle">
                <span>Teks Subtitle Adegan</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={onGoToSubtitleTab}>
                  Atur Gaya Subtitle
                </button>
              </label>
              <textarea
                id="scene-subtitle"
                className="textarea-control"
                style={{ minHeight: 68 }}
                value={scene.subtitleText}
                onChange={(e) =>
                  onUpdateScene(scene.id, (sc) => ({ ...sc, subtitleText: e.target.value }))
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label">
                <span>
                  <Volume2 size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Audio Adegan: {scene.audioName || 'Belum ada audio'}
                </span>
                <strong>{Math.round(scene.audioVolume * 100)}%</strong>
              </label>
              <div className="row-wrap">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  className="range-control"
                  style={{ flex: 1 }}
                  value={scene.audioVolume}
                  onChange={(e) =>
                    onUpdateScene(scene.id, (sc) => ({
                      ...sc,
                      audioVolume: Number(e.target.value),
                    }))
                  }
                />
                <button type="button" className="btn btn-sm" onClick={onGoToAudioTab}>
                  Rekam / Unggah Audio
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {pendingConsentCap && (
        <CodecConsentModal
          open
          capability={pendingConsentCap}
          exportTitle={`Video Adegan ${safeIdx + 1}`}
          onApprove={() => {
            const cap = pendingConsentCap;
            setPendingConsentCap(null);
            void runSceneExport(cap);
          }}
          onCancel={() => setPendingConsentCap(null)}
        />
      )}
    </div>
  );
};
