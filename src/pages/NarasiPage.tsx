import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { CustomVoiceItem, StudioProject } from '../types/studio';
import { useMediaBlobUrl } from '../hooks/useBlobUrl';
import { useDeviceVoices } from '../hooks/useDeviceVoices';
import {
  detectAudioFormatBadge,
  estimateVocalPitchFactor,
  probeAudioDuration,
  startMicrophoneRecording,
  validateAudioFile,
  type MicRecorderSession,
} from '../services/audioService';
import { saveMediaBlobToDb } from '../services/projectDb';
import { createId, formatBytes, formatDuration } from '../utils/format';
import {
  findIndonesianPresetById,
  INDONESIAN_VOICE_PRESETS,
} from '../utils/indonesianVoices';

interface NarasiPageProps {
  project: StudioProject;
  selectedSceneIndex: number;
  onSelectSceneIndex: (idx: number) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onUpdateScene: (
    sceneId: string,
    updater: (sc: StudioProject['scenes'][number]) => StudioProject['scenes'][number],
    immediate?: boolean,
  ) => void;
  onRefreshMediaBytes: (projectId: string) => Promise<void>;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
}

export const NarasiPage: React.FC<NarasiPageProps> = ({
  project,
  selectedSceneIndex,
  onSelectSceneIndex,
  onUpdateProject,
  onUpdateScene,
  onRefreshMediaBytes,
  onNotify,
}) => {
  const safeIdx = Math.min(selectedSceneIndex, Math.max(0, project.scenes.length - 1));
  const scene = project.scenes[safeIdx];

  const {
    speechSupported,
    voices,
    isSpeaking,
    refreshVoices,
    previewVoice,
    stopPreview,
  } = useDeviceVoices(project.voicePreference);

  const audioBlobState = useMediaBlobUrl(scene?.audioBlobId);
  const uploadAudioRef = useRef<HTMLInputElement>(null);
  const uploadChoiceRef = useRef<HTMLInputElement>(null);

  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const recorderSessionRef = useRef<MicRecorderSession | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (meterTimerRef.current) {
        window.clearInterval(meterTimerRef.current);
      }
      recorderSessionRef.current?.cancel();
    };
  }, []);

  if (!scene) {
    return (
      <div className="studio-card">
        <p>Belum ada adegan.</p>
      </div>
    );
  }

  const customVoices = project.customVoices ?? [];
  const selectedCustomVoice = project.voicePreference.customVoiceId
    ? customVoices.find((c) => c.id === project.voicePreference.customVoiceId) ?? null
    : null;
  const selectedPreset = !selectedCustomVoice
    ? findIndonesianPresetById(project.voicePreference.selectedPresetId)
    : null;

  const resolveEngineUri = (slot: number) =>
    voices.length > 0 ? voices[slot % voices.length]?.voiceURI ?? voices[0].voiceURI : null;

  const handleStartRecord = async () => {
    try {
      const session = await startMicrophoneRecording();
      recorderSessionRef.current = session;
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setRecording(true);

      meterTimerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
        setAudioLevel(session.getAudioLevel());
      }, 90);
    } catch (err) {
      onNotify(
        'error',
        'Izin atau akses mikrofon gagal',
        err instanceof Error ? err.message : 'Pastikan izin mikrofon diaktifkan.',
      );
    }
  };

  const handleStopAndSaveRecord = async () => {
    const session = recorderSessionRef.current;
    if (!session) return;
    if (meterTimerRef.current) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    setRecording(false);
    setAudioLevel(0);

    try {
      const recordedBlob = await session.stop();
      recorderSessionRef.current = null;
      const duration = await probeAudioDuration(recordedBlob);
      const blobId = createId('audio');
      const fileName = `Rekaman_Adegan_${safeIdx + 1}.webm`;

      await saveMediaBlobToDb({
        id: blobId,
        projectId: project.id,
        kind: 'scene_audio',
        mimeType: recordedBlob.type || 'audio/webm',
        name: fileName,
        size: recordedBlob.size,
        blob: recordedBlob,
        createdAt: Date.now(),
      });

      onUpdateScene(
        scene.id,
        (sc) => ({
          ...sc,
          audioBlobId: blobId,
          audioName: `${fileName} (${formatBytes(recordedBlob.size)})`,
          audioDurationSec: duration,
          durationSec: duration ? Math.max(1.5, Number(duration.toFixed(1))) : sc.durationSec,
        }),
        true,
      );
      await onRefreshMediaBytes(project.id);
      onNotify(
        'success',
        `Rekaman Adegan ${safeIdx + 1} disimpan`,
        duration ? `Durasi ${duration.toFixed(1)} detik` : formatBytes(recordedBlob.size),
      );
    } catch (err) {
      onNotify('error', 'Gagal menyimpan rekaman', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCancelRecord = () => {
    if (meterTimerRef.current) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    recorderSessionRef.current?.cancel();
    recorderSessionRef.current = null;
    setRecording(false);
    setAudioLevel(0);
    onNotify('info', 'Perekaman dibatalkan');
  };

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const err = validateAudioFile(file);
    if (err) {
      onNotify('error', 'File audio tidak valid', err);
      return;
    }

    try {
      const duration = await probeAudioDuration(file);
      const blobId = createId('audio');
      await saveMediaBlobToDb({
        id: blobId,
        projectId: project.id,
        kind: 'scene_audio',
        mimeType: file.type || 'audio/mpeg',
        name: file.name,
        size: file.size,
        blob: file,
        createdAt: Date.now(),
      });

      onUpdateScene(
        scene.id,
        (sc) => ({
          ...sc,
          audioBlobId: blobId,
          audioName: `${file.name} (${formatBytes(file.size)})`,
          audioDurationSec: duration,
          durationSec: duration ? Math.max(1.5, Number(duration.toFixed(1))) : sc.durationSec,
        }),
        true,
      );
      await onRefreshMediaBytes(project.id);
      onNotify(
        'success',
        `Audio Adegan ${safeIdx + 1} diunggah`,
        `${file.name} • ${formatBytes(file.size)}${duration ? ` • ${duration.toFixed(1)} dtk` : ''}`,
      );
    } catch (uploadErr) {
      onNotify(
        'error',
        'Gagal memproses file audio',
        uploadErr instanceof Error ? uploadErr.message : undefined,
      );
    }
  };

  const handleUploadCustomVoiceChoices = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const added: CustomVoiceItem[] = [];
    for (const file of files) {
      if (validateAudioFile(file)) continue;
      const [duration, pitchFactor] = await Promise.all([
        probeAudioDuration(file),
        estimateVocalPitchFactor(file),
      ]);
      const blobId = createId('vsample');
      const cleanName = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;
      await saveMediaBlobToDb({
        id: blobId,
        projectId: project.id,
        kind: 'voice_sample',
        mimeType: file.type || 'audio/mpeg',
        name: file.name,
        size: file.size,
        blob: file,
        createdAt: Date.now(),
      });
      added.push({
        id: createId('cv'),
        name: cleanName,
        format: detectAudioFormatBadge(file),
        blobId,
        mimeType: file.type || 'audio/mpeg',
        sizeBytes: file.size,
        durationSec: duration,
        estimatedPitchFactor: pitchFactor,
        createdAt: Date.now(),
      });
    }

    if (added.length === 0) {
      onNotify('error', 'Tidak ada file audio valid');
      return;
    }

    const first = added[0];
    onUpdateProject(
      (prev) => ({
        ...prev,
        customVoices: [...(prev.customVoices ?? []), ...added],
        voicePreference: {
          ...prev.voicePreference,
          customVoiceId: first.id,
          selectedPresetId: null,
          voiceURI: resolveEngineUri(Math.round(first.estimatedPitchFactor * 10)),
          voiceName: first.name,
          voiceLang: 'id-ID',
          pitch: first.estimatedPitchFactor,
        },
      }),
      true,
    );
    await onRefreshMediaBytes(project.id);
    onNotify('success', `${added.length} suara tambahan disimpan`);
  };

  const selectValue = selectedCustomVoice
    ? `custom:${selectedCustomVoice.id}`
    : `preset:${selectedPreset?.id ?? INDONESIAN_VOICE_PRESETS[0].id}`;

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h1 className="card-title">Narasi &amp; Suara Per Adegan</h1>
            <p className="card-subtitle">
              Pilih dari {INDONESIAN_VOICE_PRESETS.length} suara Bahasa Indonesia, tambahkan file suara sendiri lewat Kirim Suara, atau rekam langsung per adegan.
            </p>
          </div>
        </div>

        <div className="scene-chip-row" style={{ marginBottom: 14 }}>
          {project.scenes.map((sc, idx) => (
            <button
              key={sc.id}
              type="button"
              className={`scene-chip ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => onSelectSceneIndex(idx)}
            >
              Adegan {idx + 1} {sc.audioBlobId ? '🔊' : ''}
            </button>
          ))}
        </div>

        <div className="grid-2">
          <div className="scene-card-item">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="badge badge-amber">Audio Video — Adegan {safeIdx + 1}</span>
              {scene.audioDurationSec && (
                <span className="badge badge-cyan">{scene.audioDurationSec.toFixed(1)} dtk</span>
              )}
            </div>

            <div
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 10,
                padding: 12,
                fontSize: '0.88rem',
                lineHeight: 1.5,
                color: 'var(--text-secondary)',
              }}
            >
              {scene.narrationText || '(Belum ada teks narasi untuk adegan ini)'}
            </div>

            {!recording ? (
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleStartRecord}
                >
                  <Mic size={17} />
                  <span>Rekam Suara (Mikrofon)</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => uploadAudioRef.current?.click()}
                >
                  <Upload size={17} />
                  <span>Unggah File Audio</span>
                </button>
                <input
                  ref={uploadAudioRef}
                  type="file"
                  accept="audio/*"
                  style={{ display: 'none' }}
                  onChange={handleUploadAudio}
                />
              </div>
            ) : (
              <div className="alert-banner alert-warning" style={{ flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                  <strong>Merekam Suara... {formatDuration(recordSeconds)}</strong>
                  <span>Mikrofon Aktif</span>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${Math.max(6, Math.round(audioLevel * 100))}%` }}
                  />
                </div>
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleStopAndSaveRecord}
                  >
                    <Square size={14} />
                    <span>Selesai &amp; Simpan</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={handleCancelRecord}
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}

            {scene.audioBlobId && audioBlobState.url ? (
              <div className="page-stack" style={{ marginTop: 4 }}>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  File aktif: <strong>{scene.audioName}</strong>
                </div>
                <audio
                  controls
                  src={audioBlobState.url}
                  style={{ width: '100%' }}
                />

                <div className="field-group">
                  <label className="field-label">
                    <span>
                      <Volume2 size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                      Volume Audio Adegan
                    </span>
                    <strong>{Math.round(scene.audioVolume * 100)}%</strong>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    className="range-control"
                    value={scene.audioVolume}
                    onChange={(e) =>
                      onUpdateScene(scene.id, (sc) => ({
                        ...sc,
                        audioVolume: Number(e.target.value),
                      }))
                    }
                  />
                </div>

                <div className="row-wrap">
                  {scene.audioDurationSec && (
                    <button
                      type="button"
                      className="btn btn-sm btn-cyan"
                      onClick={() =>
                        onUpdateScene(
                          scene.id,
                          (sc) => ({
                            ...sc,
                            durationSec: Math.max(1, Number((sc.audioDurationSec ?? 4).toFixed(1))),
                          }),
                          true,
                        )
                      }
                    >
                      Sinkronkan Durasi ({scene.audioDurationSec.toFixed(1)} dtk)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() =>
                      onUpdateScene(
                        scene.id,
                        (sc) => ({
                          ...sc,
                          audioBlobId: null,
                          audioName: null,
                          audioDurationSec: null,
                        }),
                        true,
                      )
                    }
                  >
                    <Trash2 size={14} />
                    <span>Hapus Audio Adegan</span>
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Belum ada file audio terpasang pada Adegan {safeIdx + 1}.
              </div>
            )}
          </div>

          <div className="scene-card-item">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="badge badge-cyan">
                Suara Indonesia ({INDONESIAN_VOICE_PRESETS.length + customVoices.length})
              </span>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-sm btn-gold"
                  onClick={() => uploadChoiceRef.current?.click()}
                >
                  <Upload size={14} />
                  <span>Kirim Suara</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={refreshVoices}
                  aria-label="Muat ulang daftar suara Indonesia"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
              <input
                ref={uploadChoiceRef}
                type="file"
                accept="audio/*"
                multiple
                style={{ display: 'none' }}
                onChange={handleUploadCustomVoiceChoices}
              />
            </div>

            {!speechSupported ? (
              <div className="alert-banner alert-error">
                <span>Browser ini tidak mendukung pratinjau suara otomatis.</span>
              </div>
            ) : (
              <>
                <div className="field-group">
                  <label className="field-label" htmlFor="voice-select">
                    Pilih Suara Indonesia &amp; Tambahan ({INDONESIAN_VOICE_PRESETS.length + customVoices.length})
                  </label>
                  <select
                    id="voice-select"
                    className="select-control"
                    value={selectValue}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith('custom:')) {
                        const id = val.slice('custom:'.length);
                        const found = customVoices.find((c) => c.id === id);
                        if (found) {
                          const nextPref = {
                            ...project.voicePreference,
                            customVoiceId: found.id,
                            selectedPresetId: null,
                            voiceURI: resolveEngineUri(Math.round(found.estimatedPitchFactor * 10)),
                            voiceName: found.name,
                            voiceLang: 'id-ID',
                            pitch: found.estimatedPitchFactor,
                          };
                          onUpdateProject(
                            (prev) => ({
                              ...prev,
                              voicePreference: nextPref,
                            }),
                            true,
                          );
                          previewVoice(scene.narrationText || scene.subtitleText, nextPref);
                        }
                        return;
                      }

                      const presetId = val.slice('preset:'.length);
                      const preset = findIndonesianPresetById(presetId);
                      const nextPref = {
                        ...project.voicePreference,
                        customVoiceId: null,
                        selectedPresetId: preset.id,
                        voiceURI: resolveEngineUri(preset.engineSlot),
                        voiceName: preset.name,
                        voiceLang: preset.lang,
                        rate: preset.rate,
                        pitch: preset.pitch,
                      };
                      onUpdateProject(
                        (prev) => ({
                          ...prev,
                          voicePreference: nextPref,
                        }),
                        true,
                      );
                      previewVoice(scene.narrationText || scene.subtitleText, nextPref);
                    }}
                  >
                    {customVoices.length > 0 && (
                      <optgroup label={`Suara Tambahan (${customVoices.length})`}>
                        {customVoices.map((cv) => (
                          <option key={cv.id} value={`custom:${cv.id}`}>
                            {cv.name} ({cv.format})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={`Narator Bahasa Indonesia (${INDONESIAN_VOICE_PRESETS.length})`}>
                      {INDONESIAN_VOICE_PRESETS.map((p) => (
                        <option key={p.id} value={`preset:${p.id}`}>
                          {p.name} ({p.genderLabel})
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field-group">
                    <label className="field-label">
                      <span>Kecepatan</span>
                      <strong>{project.voicePreference.rate.toFixed(1)}×</strong>
                    </label>
                    <input
                      type="range"
                      min={0.6}
                      max={1.6}
                      step={0.1}
                      className="range-control"
                      value={project.voicePreference.rate}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          voicePreference: {
                            ...prev.voicePreference,
                            rate: Number(e.target.value),
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">
                      <span>Nada (Pitch)</span>
                      <strong>{project.voicePreference.pitch.toFixed(1)}</strong>
                    </label>
                    <input
                      type="range"
                      min={0.6}
                      max={1.5}
                      step={0.1}
                      className="range-control"
                      value={project.voicePreference.pitch}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          voicePreference: {
                            ...prev.voicePreference,
                            pitch: Number(e.target.value),
                          },
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="row-wrap">
                  {!isSpeaking ? (
                    <button
                      type="button"
                      className="btn btn-cyan"
                      onClick={() => {
                        const res = previewVoice(scene.narrationText);
                        if (!res.ok && res.error) {
                          onNotify('warning', 'Pratinjau suara tidak dapat diputar', res.error);
                        }
                      }}
                    >
                      <Play size={16} />
                      <span>Pratinjau Suara Narasi</span>
                    </button>
                  ) : (
                    <button type="button" className="btn btn-danger" onClick={stopPreview}>
                      <Square size={15} />
                      <span>Hentikan Suara</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
