import React from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import type {
  StudioProject,
  SubtitleAlign,
  SubtitleFontFamily,
  SubtitleStyle,
} from '../types/studio';
import { SceneCanvasPreview } from '../components/SceneCanvasPreview';

interface SubtitlePageProps {
  project: StudioProject;
  selectedSceneIndex: number;
  onSelectSceneIndex: (idx: number) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onUpdateScene: (
    sceneId: string,
    updater: (sc: StudioProject['scenes'][number]) => StudioProject['scenes'][number],
    immediate?: boolean,
  ) => void;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
}

export const SubtitlePage: React.FC<SubtitlePageProps> = ({
  project,
  selectedSceneIndex,
  onSelectSceneIndex,
  onUpdateProject,
  onUpdateScene,
  onNotify,
}) => {
  const safeIdx = Math.min(selectedSceneIndex, Math.max(0, project.scenes.length - 1));
  const scene = project.scenes[safeIdx];
  const style = project.defaultSubtitleStyle;

  if (!scene) {
    return (
      <div className="studio-card">
        <p>Belum ada adegan.</p>
      </div>
    );
  }

  const updateStyle = (patch: Partial<SubtitleStyle>) => {
    onUpdateProject((prev) => ({
      ...prev,
      defaultSubtitleStyle: {
        ...prev.defaultSubtitleStyle,
        ...patch,
      },
    }));
  };

  const handleGenerateAllSubtitles = () => {
    onUpdateProject(
      (prev) => ({
        ...prev,
        scenes: prev.scenes.map((sc) => ({
          ...sc,
          subtitleText: sc.narrationText.trim() || sc.subtitleText,
        })),
      }),
      true,
    );
    onNotify('success', 'Subtitle otomatis dibuat dari teks narasi seluruh adegan');
  };

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header" style={{ marginBottom: 10 }}>
          <div>
            <h1 className="card-title">Editor &amp; Desain Subtitle</h1>
            <p className="card-subtitle">
              Sentuh dan geser langsung kotak subtitle di pratinjau video untuk mengatur posisinya. Subtitle selalu terkunci di dalam batas layar.
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleGenerateAllSubtitles}>
            <Wand2 size={15} />
            <span>Buat Subtitle Semua Adegan</span>
          </button>
        </div>

        <div className="scene-chip-row">
          {project.scenes.map((sc, idx) => (
            <button
              key={sc.id}
              type="button"
              className={`scene-chip ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => onSelectSceneIndex(idx)}
            >
              Adegan {idx + 1}
            </button>
          ))}
        </div>
      </section>

      <div className="grid-2">
        <section className="studio-card">
          <div className="studio-card-header">
            <h2 className="card-title">Pratinjau Interaktif (Geser dengan Jari)</h2>
            <span className="badge badge-cyan">
              X {style.xPercent}% • Y {style.yPercent}%
            </span>
          </div>

          <SceneCanvasPreview
            scene={scene}
            sceneNumber={safeIdx + 1}
            aspectRatio={project.aspectRatio}
            defaultSubtitleStyle={style}
            maxWidthPx={380}
            allowTouchDragSubtitle
            onSubtitleDrag={(xPercent, yPercent) => updateStyle({ xPercent, yPercent })}
          />
        </section>

        <section className="studio-card">
          <div className="studio-card-header">
            <h2 className="card-title">Teks &amp; Gaya Subtitle</h2>
          </div>

          <div className="page-stack">
            <div className="field-group">
              <label className="field-label" htmlFor="sub-manual-edit">
                <span>Teks Subtitle Adegan {safeIdx + 1}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() =>
                    onUpdateScene(
                      scene.id,
                      (sc) => ({ ...sc, subtitleText: sc.narrationText }),
                      true,
                    )
                  }
                >
                  Ambil dari Narasi
                </button>
              </label>
              <textarea
                id="sub-manual-edit"
                className="textarea-control"
                style={{ minHeight: 74 }}
                value={scene.subtitleText}
                onChange={(e) =>
                  onUpdateScene(scene.id, (sc) => ({ ...sc, subtitleText: e.target.value }))
                }
              />
            </div>

            <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field-group">
                <label className="field-label">
                  <span>Posisi Horizontal</span>
                  <strong>{style.xPercent}%</strong>
                </label>
                <input
                  type="range"
                  min={5}
                  max={95}
                  className="range-control"
                  value={style.xPercent}
                  onChange={(e) => updateStyle({ xPercent: Number(e.target.value) })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Posisi Vertikal</span>
                  <strong>{style.yPercent}%</strong>
                </label>
                <input
                  type="range"
                  min={6}
                  max={94}
                  className="range-control"
                  value={style.yPercent}
                  onChange={(e) => updateStyle({ yPercent: Number(e.target.value) })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Ukuran Huruf</span>
                  <strong>{style.fontSize} px</strong>
                </label>
                <input
                  type="range"
                  min={20}
                  max={68}
                  className="range-control"
                  value={style.fontSize}
                  onChange={(e) => updateStyle({ fontSize: Number(e.target.value) })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Lebar Kotak Subtitle</span>
                  <strong>{style.boxWidthPercent}%</strong>
                </label>
                <input
                  type="range"
                  min={40}
                  max={96}
                  className="range-control"
                  value={style.boxWidthPercent}
                  onChange={(e) => updateStyle({ boxWidthPercent: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field-group">
                <label className="field-label" htmlFor="sub-font-family">
                  Jenis Huruf
                </label>
                <select
                  id="sub-font-family"
                  className="select-control"
                  value={style.fontFamily}
                  onChange={(e) =>
                    updateStyle({ fontFamily: e.target.value as SubtitleFontFamily })
                  }
                >
                  <option value="Plus Jakarta Sans, system-ui, sans-serif">Modern Sans</option>
                  <option value="Georgia, serif">Klasik Serif</option>
                  <option value="Impact, Arial Black, sans-serif">Tebal Sinema</option>
                  <option value="ui-monospace, SFMono-Regular, monospace">Monospace</option>
                </select>
              </div>

              <div className="field-group">
                <label className="field-label">Perataan Teks</label>
                <div className="row-wrap">
                  {(
                    [
                      { id: 'left', icon: AlignLeft, label: 'Kiri' },
                      { id: 'center', icon: AlignCenter, label: 'Tengah' },
                      { id: 'right', icon: AlignRight, label: 'Kanan' },
                    ] as Array<{ id: SubtitleAlign; icon: LucideIcon; label: string }>
                  ).map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`btn btn-sm ${style.align === item.id ? 'btn-primary' : ''}`}
                        onClick={() => updateStyle({ align: item.id })}
                        aria-label={`Rata ${item.label}`}
                      >
                        <Icon size={15} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="field-group">
                <label className="field-label" htmlFor="sub-text-color">
                  Warna Teks
                </label>
                <input
                  id="sub-text-color"
                  type="color"
                  className="input-control"
                  style={{ padding: 4 }}
                  value={style.textColor}
                  onChange={(e) => updateStyle({ textColor: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="sub-bg-color">
                  Warna Latar
                </label>
                <input
                  id="sub-bg-color"
                  type="color"
                  className="input-control"
                  style={{ padding: 4 }}
                  value={style.bgColor}
                  onChange={(e) => updateStyle({ bgColor: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="sub-outline-color">
                  Warna Garis Tepi
                </label>
                <input
                  id="sub-outline-color"
                  type="color"
                  className="input-control"
                  style={{ padding: 4 }}
                  value={style.outlineColor}
                  onChange={(e) => updateStyle({ outlineColor: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field-group">
                <label className="field-label">
                  <span>Transparansi Latar</span>
                  <strong>{Math.round(style.bgOpacity * 100)}%</strong>
                </label>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  className="range-control"
                  value={style.bgOpacity}
                  onChange={(e) => updateStyle({ bgOpacity: Number(e.target.value) })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>Tebal Garis Tepi</span>
                  <strong>{style.outlineWidth} px</strong>
                </label>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  className="range-control"
                  value={style.outlineWidth}
                  onChange={(e) => updateStyle({ outlineWidth: Number(e.target.value) })}
                />
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
