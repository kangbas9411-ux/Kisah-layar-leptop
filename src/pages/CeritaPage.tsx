import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Plus,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { SceneItem, SplitMode, StudioProject } from '../types/studio';
import { createId } from '../utils/format';
import { createDefaultSceneMotionFields } from '../utils/motionMath';
import { estimateNarrationDurationSec } from '../utils/sceneDuration';
import { splitStoryText } from '../utils/storySplitter';

interface CeritaPageProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
  onGoToSceneEditor: () => void;
}

export const CeritaPage: React.FC<CeritaPageProps> = ({
  project,
  onUpdateProject,
  onNotify,
  onGoToSceneEditor,
}) => {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const handleAutoSplit = () => {
    const segments = splitStoryText(
      project.rawStory,
      project.splitConfig.mode,
      project.splitConfig.maxChars,
    );
    if (segments.length === 0) {
      onNotify('warning', 'Teks cerita masih kosong', 'Tempel atau ketik cerita terlebih dahulu.');
      return;
    }

    onUpdateProject((prev) => {
      const nextScenes: SceneItem[] = segments.map((text, idx) => {
        const existing = prev.scenes[idx];
        const motionDefaults = createDefaultSceneMotionFields(idx + 1);
        return {
          id: existing?.id ?? createId('scene'),
          order: idx,
          narrationText: text,
          subtitleText: text,
          imageBlobId: existing?.imageBlobId ?? null,
          imageName: existing?.imageName ?? null,
          imageScale: existing?.imageScale ?? 1,
          imageOffsetX: existing?.imageOffsetX ?? 0,
          imageOffsetY: existing?.imageOffsetY ?? 0,
          imageFit: existing?.imageFit ?? 'cover',
          motionType: existing?.motionType ?? motionDefaults.motionType,
          motionSpeed: existing?.motionSpeed ?? motionDefaults.motionSpeed,
          motionStartScale: existing?.motionStartScale ?? motionDefaults.motionStartScale,
          motionStartX: existing?.motionStartX ?? motionDefaults.motionStartX,
          motionStartY: existing?.motionStartY ?? motionDefaults.motionStartY,
          motionEndScale: existing?.motionEndScale ?? motionDefaults.motionEndScale,
          motionEndX: existing?.motionEndX ?? motionDefaults.motionEndX,
          motionEndY: existing?.motionEndY ?? motionDefaults.motionEndY,
          audioBlobId: existing?.audioBlobId ?? null,
          audioName: existing?.audioName ?? null,
          audioDurationSec: existing?.audioDurationSec ?? null,
          audioVolume: existing?.audioVolume ?? 1,
          durationSec:
            existing?.audioDurationSec && existing.audioDurationSec > 0
              ? Math.max(2, Number((existing.audioDurationSec + 0.35).toFixed(1)))
              : estimateNarrationDurationSec(text, prev.voicePreference.rate),
          transition: existing?.transition ?? 'fade',
          transitionDurationSec: existing?.transitionDurationSec ?? 0.6,
          subtitleStyleOverride: existing?.subtitleStyleOverride,
        };
      });
      return {
        ...prev,
        scenes: nextScenes,
      };
    }, true);

    onNotify(
      'success',
      `Cerita dibagi menjadi ${segments.length} adegan`,
      'Kata, tanda baca, dan urutan cerita tetap terjaga utuh.',
    );
  };

  const handleAddScene = () => {
    onUpdateProject((prev) => {
      const newScene: SceneItem = {
        id: createId('scene'),
        order: prev.scenes.length,
        narrationText: '',
        subtitleText: '',
        imageBlobId: null,
        imageName: null,
        imageScale: 1,
        imageOffsetX: 0,
        imageOffsetY: 0,
        imageFit: 'cover',
        ...createDefaultSceneMotionFields(prev.scenes.length + 1),
        audioBlobId: null,
        audioName: null,
        audioDurationSec: null,
        audioVolume: 1,
        durationSec: 4,
        transition: 'fade',
        transitionDurationSec: 0.6,
      };
      return {
        ...prev,
        scenes: [...prev.scenes, newScene],
      };
    }, true);
    onNotify('success', 'Adegan baru ditambahkan');
  };

  const handleDuplicateScene = (index: number) => {
    onUpdateProject((prev) => {
      const target = prev.scenes[index];
      if (!target) return prev;
      const copy: SceneItem = {
        ...target,
        id: createId('scene'),
      };
      const next = [...prev.scenes];
      next.splice(index + 1, 0, copy);
      return {
        ...prev,
        scenes: next.map((sc, i) => ({ ...sc, order: i })),
      };
    }, true);
    onNotify('success', `Adegan ${index + 1} diduplikasi`);
  };

  const handleDeleteScene = (index: number) => {
    if (project.scenes.length <= 1) {
      onNotify('warning', 'Minimal harus ada 1 adegan dalam proyek');
      return;
    }
    onUpdateProject((prev) => {
      const filtered = prev.scenes.filter((_, i) => i !== index);
      return {
        ...prev,
        scenes: filtered.map((sc, i) => ({ ...sc, order: i })),
      };
    }, true);
    onNotify('info', `Adegan ${index + 1} dihapus`);
  };

  const moveScene = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= project.scenes.length || fromIndex === toIndex) return;
    onUpdateProject((prev) => {
      const list = [...prev.scenes];
      const [moved] = list.splice(fromIndex, 1);
      list.splice(toIndex, 0, moved);
      return {
        ...prev,
        scenes: list.map((sc, i) => ({ ...sc, order: i })),
      };
    }, true);
  };

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h1 className="card-title">Editor Cerita &amp; Naskah</h1>
            <p className="card-subtitle">
              Tempel cerita panjang Anda, lalu bagi otomatis menjadi adegan rapi tanpa memotong kata atau tanda baca. Perubahan tersimpan otomatis.
            </p>
          </div>
          <span className="badge badge-cyan">{project.rawStory.length} karakter</span>
        </div>

        <div className="page-stack">
          <div className="field-group">
            <label className="field-label" htmlFor="story-textarea">
              <span>Naskah Cerita Lengkap</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    rawStory:
                      'Di sebuah desa pesisir yang tenang, seorang nelayan tua bernama Pak Darma menatap cakrawala senja.\n\nAngin laut membawa kabar tentang badai besar yang akan datang malam ini.\n\nNamun lentera kecil di dermaga tetap menyala, menjadi penunjuk jalan bagi perahu-perahu yang pulang.',
                  }))
                }
              >
                Isi Contoh Naskah
              </button>
            </label>
            <textarea
              id="story-textarea"
              className="textarea-control"
              rows={7}
              placeholder="Tempel atau ketik cerita Anda di sini..."
              value={project.rawStory}
              onChange={(e) =>
                onUpdateProject((prev) => ({ ...prev, rawStory: e.target.value }))
              }
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 12,
              alignItems: 'end',
            }}
          >
            <div className="field-group">
              <label className="field-label" htmlFor="split-mode-select">
                Metode Pemisahan Adegan
              </label>
              <select
                id="split-mode-select"
                className="select-control"
                value={project.splitConfig.mode}
                onChange={(e) =>
                  onUpdateProject((prev) => ({
                    ...prev,
                    splitConfig: {
                      ...prev.splitConfig,
                      mode: e.target.value as SplitMode,
                    },
                  }))
                }
              >
                <option value="paragraph">Berdasarkan Paragraf</option>
                <option value="sentence">Berdasarkan Kalimat</option>
                <option value="chars">Berdasarkan Jumlah Karakter Maksimal</option>
              </select>
            </div>

            {project.splitConfig.mode === 'chars' && (
              <div className="field-group">
                <label className="field-label" htmlFor="max-chars-input">
                  <span>Batas Panjang Teks / Adegan</span>
                  <strong>{project.splitConfig.maxChars} karakter</strong>
                </label>
                <input
                  id="max-chars-input"
                  type="range"
                  min={60}
                  max={400}
                  step={10}
                  className="range-control"
                  value={project.splitConfig.maxChars}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({
                      ...prev,
                      splitConfig: {
                        ...prev.splitConfig,
                        maxChars: Number(e.target.value),
                      },
                    }))
                  }
                />
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={handleAutoSplit}
            >
              <Scissors size={18} />
              <span>Bagi Cerita Otomatis</span>
            </button>
          </div>
        </div>
      </section>

      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h2 className="card-title">Daftar Adegan Cerita ({project.scenes.length})</h2>
            <p className="card-subtitle">
              Seret kartu (drag-and-drop) atau gunakan tombol panah untuk mengubah urutan adegan.
            </p>
          </div>
          <div className="row-wrap">
            <button type="button" className="btn btn-sm" onClick={handleAddScene}>
              <Plus size={16} />
              <span>Tambah Adegan</span>
            </button>
            <button type="button" className="btn btn-sm btn-cyan" onClick={onGoToSceneEditor}>
              <span>Buka Editor Adegan</span>
            </button>
          </div>
        </div>

        <div className="page-stack">
          {project.scenes.map((scene, idx) => (
            <div
              key={scene.id}
              draggable
              onDragStart={() => setDragIndex(idx)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverIndex(idx);
              }}
              onDragLeave={() => {
                if (dragOverIndex === idx) setDragOverIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== idx) {
                  moveScene(dragIndex, idx);
                }
                setDragIndex(null);
                setDragOverIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDragOverIndex(null);
              }}
              className={`scene-card-item ${dragOverIndex === idx ? 'selected' : ''}`}
              style={{
                opacity: dragIndex === idx ? 0.65 : 1,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: 'var(--text-muted)', cursor: 'grab' }} title="Seret untuk ubah urutan">
                    <GripVertical size={18} />
                  </span>
                  <span className="badge badge-amber">Adegan {idx + 1}</span>
                  <span className="badge">{scene.narrationText.length} huruf</span>
                </div>

                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={idx === 0}
                    onClick={() => moveScene(idx, idx - 1)}
                    aria-label={`Naikkan Adegan ${idx + 1}`}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={idx === project.scenes.length - 1}
                    onClick={() => moveScene(idx, idx + 1)}
                    aria-label={`Turunkan Adegan ${idx + 1}`}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleDuplicateScene(idx)}
                    aria-label={`Duplikasi Adegan ${idx + 1}`}
                  >
                    <Copy size={14} />
                    <span>Duplikasi</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => handleDeleteScene(idx)}
                    aria-label={`Hapus Adegan ${idx + 1}`}
                  >
                    <Trash2 size={14} />
                    <span>Hapus</span>
                  </button>
                </div>
              </div>

              <textarea
                className="textarea-control"
                style={{ minHeight: 82 }}
                placeholder={`Tulis teks narasi untuk Adegan ${idx + 1}...`}
                value={scene.narrationText}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateProject((prev) => ({
                    ...prev,
                    scenes: prev.scenes.map((sc) =>
                      sc.id === scene.id
                        ? {
                            ...sc,
                            narrationText: val,
                            subtitleText: sc.subtitleText === sc.narrationText ? val : sc.subtitleText,
                          }
                        : sc,
                    ),
                  }));
                }}
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
