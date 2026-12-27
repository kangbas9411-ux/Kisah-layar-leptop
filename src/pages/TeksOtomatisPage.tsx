import React, { useEffect, useState } from 'react';
import { BookOpenText, Captions, Sparkles, Volume2, Wand2 } from 'lucide-react';
import type { SceneItem, StudioProject, ToastLevel } from '../types/studio';
import { CeritaPage } from './CeritaPage';
import { SubtitlePage } from './SubtitlePage';

interface TeksOtomatisPageProps {
  project: StudioProject;
  selectedSceneIndex: number;
  onSelectSceneIndex: (idx: number) => void;
  aiBusy: boolean;
  ttsBusy: boolean;
  busyStatus: string;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onUpdateScene: (
    sceneId: string,
    updater: (sc: SceneItem) => SceneItem,
    immediate?: boolean,
  ) => void;
  onNotify: (level: ToastLevel, title: string, detail?: string) => void;
  onGenerateGeminiText: (opts?: {
    promptOverride?: string;
    styleOverride?: string;
    sceneCountOverride?: number;
  }) => Promise<unknown>;
  onSynthesizeAllVoices: () => Promise<number>;
  onSmartMatchImages?: () => Promise<void>;
  onFitDurations?: () => void;
  onGoToVideoStudio: () => void;
}

const AI_MODES = ['Otomatis', 'Promo Produk', 'Cerita Nusantara', 'Edukasi', 'Dramatis'];

export const TeksOtomatisPage: React.FC<TeksOtomatisPageProps> = ({
  project,
  selectedSceneIndex,
  onSelectSceneIndex,
  aiBusy,
  ttsBusy,
  busyStatus,
  onUpdateProject,
  onUpdateScene,
  onNotify,
  onGenerateGeminiText,
  onSynthesizeAllVoices,
  onSmartMatchImages,
  onFitDurations,
  onGoToVideoStudio,
}) => {
  const [subTab, setSubTab] = useState<'ai' | 'cerita' | 'subtitle'>('ai');
  const [sceneCountDraft, setSceneCountDraft] = useState<string>(String(project.scenes.length));

  useEffect(() => {
    setSceneCountDraft(String(project.scenes.length));
  }, [project.id, project.scenes.length]);

  const parsedSceneCount = Math.max(
    1,
    Math.min(60, parseInt(sceneCountDraft || String(project.scenes.length), 10) || 1),
  );

  return (
    <div className="page-stack">
      <div className="segmented-pills">
        <button
          type="button"
          className={`scene-chip ${subTab === 'ai' ? 'active' : ''}`}
          onClick={() => setSubTab('ai')}
        >
          <Sparkles size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
          Gemini AI Otomatis
        </button>
        <button
          type="button"
          className={`scene-chip ${subTab === 'cerita' ? 'active' : ''}`}
          onClick={() => setSubTab('cerita')}
        >
          <BookOpenText size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
          Naskah &amp; Bagi Adegan
        </button>
        <button
          type="button"
          className={`scene-chip ${subTab === 'subtitle' ? 'active' : ''}`}
          onClick={() => setSubTab('subtitle')}
        >
          <Captions size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
          Gaya &amp; Posisi Subtitle
        </button>
      </div>

      {subTab === 'ai' && (
        <section className="studio-card page-stack">
          <h1 className="card-title">
            <Sparkles size={19} color="#4ade80" />
            <span>Teks &amp; Suara Otomatis</span>
          </h1>

          <div className="field-group">
            <label className="field-label" htmlFor="full-ai-prompt">
              Ide Cerita / Kalimat Promo Produk
            </label>
            <textarea
              id="full-ai-prompt"
              className="textarea-control"
              style={{ minHeight: 88 }}
              placeholder="Contoh: Buat promo madu hutan asli diskon 40% dengan kalimat persuasif singkat, atau ceritakan kisah Malin Kundang dari lahir hingga dewasa..."
              value={project.aiPrompt ?? ''}
              onChange={(e) =>
                onUpdateProject((prev) => ({ ...prev, aiPrompt: e.target.value }))
              }
            />
          </div>

          <div className="field-group">
            <span className="field-label">Gaya Penulisan</span>
            <div className="segmented-pills" style={{ flexWrap: 'wrap' }}>
              {AI_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`scene-chip ${(project.aiStylePreset ?? 'Otomatis') === m ? 'active' : ''}`}
                  onClick={() =>
                    onUpdateProject((prev) => ({ ...prev, aiStylePreset: m }), true)
                  }
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {(aiBusy || ttsBusy) && (
            <div className="alert-banner alert-info">
              <span>{busyStatus || 'Sedang memproses...'}</span>
            </div>
          )}

          <div className="page-stack" style={{ gap: 8 }}>
            <div className="ai-split-action-row">
              <button
                type="button"
                className="btn btn-primary ai-split-action-btn"
                disabled={aiBusy || ttsBusy}
                onClick={() => {
                  setSceneCountDraft(String(parsedSceneCount));
                  void onGenerateGeminiText({ sceneCountOverride: parsedSceneCount });
                }}
              >
                <Wand2 size={16} style={{ flexShrink: 0 }} />
                <span>1. Buat Teks Narasi &amp; Subtitle ({parsedSceneCount} Adegan)</span>
              </button>

              <label className="scene-count-cut-box" htmlFor="fullpage-scene-cut-count">
                <span className="scene-count-cut-label">Potong</span>
                <input
                  id="fullpage-scene-cut-count"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={60}
                  aria-label="Jumlah potong adegan"
                  className="scene-count-cut-input"
                  value={sceneCountDraft}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, '');
                    if (!digits) {
                      setSceneCountDraft('');
                      return;
                    }
                    const num = parseInt(digits, 10);
                    setSceneCountDraft(String(Math.min(60, num)));
                  }}
                  onBlur={() => setSceneCountDraft(String(parsedSceneCount))}
                />
              </label>
            </div>

            <button
              type="button"
              className="btn btn-cyan"
              disabled={aiBusy || ttsBusy}
              onClick={() => void onSynthesizeAllVoices()}
            >
              <Volume2 size={16} />
              <span>2. Buat Audio Suara Otomatis Semua Adegan</span>
            </button>

            {(onSmartMatchImages || onFitDurations) && (
              <div className="row-wrap" style={{ gap: 8 }}>
                {onSmartMatchImages && (
                  <button
                    type="button"
                    className="btn btn-gold"
                    style={{ flex: '1 1 240px' }}
                    disabled={aiBusy || ttsBusy}
                    onClick={() => void onSmartMatchImages()}
                  >
                    <Sparkles size={16} />
                    <span>3. Cocokkan Gambar &amp; Durasi Pintar (AI)</span>
                  </button>
                )}
                {onFitDurations && (
                  <button
                    type="button"
                    className="btn"
                    disabled={aiBusy || ttsBusy}
                    onClick={onFitDurations}
                  >
                    <span>Paskan Durasi Saja</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="divider" />

          <div className="page-stack">
            <strong style={{ fontSize: '0.88rem' }}>
              Hasil Teks Per Adegan ({project.scenes.length})
            </strong>
            {project.scenes.map((sc, idx) => (
              <div key={sc.id} className="scene-card-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="badge badge-success">Adegan {idx + 1}</span>
                  <span className="badge">
                    {sc.audioBlobId
                      ? `Audio Siap (${sc.durationSec.toFixed(1)} dtk)`
                      : `Durasi ${sc.durationSec.toFixed(1)} dtk`}
                  </span>
                </div>
                <textarea
                  className="textarea-control"
                  style={{ minHeight: 68 }}
                  value={sc.narrationText}
                  placeholder={`Teks narasi Adegan ${idx + 1}...`}
                  onChange={(e) =>
                    onUpdateScene(sc.id, (prevSc) => ({
                      ...prevSc,
                      narrationText: e.target.value,
                      subtitleText: prevSc.subtitleText || e.target.value,
                    }))
                  }
                />
                <input
                  type="text"
                  className="input-control"
                  value={sc.subtitleText}
                  placeholder={`Subtitle Adegan ${idx + 1}...`}
                  onChange={(e) =>
                    onUpdateScene(sc.id, (prevSc) => ({
                      ...prevSc,
                      subtitleText: e.target.value,
                    }))
                  }
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {subTab === 'cerita' && (
        <CeritaPage
          project={project}
          onUpdateProject={onUpdateProject}
          onNotify={onNotify}
          onGoToSceneEditor={onGoToVideoStudio}
        />
      )}

      {subTab === 'subtitle' && (
        <SubtitlePage
          project={project}
          selectedSceneIndex={selectedSceneIndex}
          onSelectSceneIndex={onSelectSceneIndex}
          onUpdateProject={onUpdateProject}
          onUpdateScene={onUpdateScene}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
