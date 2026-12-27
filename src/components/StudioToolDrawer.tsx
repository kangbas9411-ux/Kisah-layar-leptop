import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  KeyRound,
  Mic,
  Music,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import type {
  AspectRatio,
  BackgroundMusicMood,
  CustomVoiceItem,
  MotionType,
  SceneItem,
  StudioProject,
  ToastLevel,
  VoicePreference,
} from '../types/studio';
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
import {
  getSynthesizedMusicWavBlob,
  MUSIC_MOOD_OPTIONS,
} from '../services/musicSynthService';
import {
  deleteMediaBlobFromDb,
  getMediaBlobFromDb,
  saveMediaBlobToDb,
} from '../services/projectDb';
import { isAndroidNativeBridgeAvailable } from '../services/aiStudioBridge';
import {
  clearStoredUserGeminiApiKey,
  formatWebTtsEngineLabel,
  getLastWebTtsEngineUsed,
  getStoredUserGeminiApiKey,
  setStoredUserGeminiApiKey,
} from '../services/webTtsService';
import { KolasePage } from '../pages/KolasePage';
import { createId, formatBytes, formatDuration } from '../utils/format';
import {
  findIndonesianPresetById,
  INDONESIAN_VOICE_PRESETS,
} from '../utils/indonesianVoices';
import {
  getMotionLabel,
  getPresetMotionEndpoints,
  MOTION_OPTIONS,
} from '../utils/motionMath';

export type StudioToolTab = 'teks' | 'suara' | 'musik' | 'rasio' | 'kolase' | 'gaya';

interface StudioToolDrawerProps {
  activeTool: StudioToolTab;
  project: StudioProject;
  scene: SceneItem;
  sceneIndex: number;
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
}

const STYLE_PRESETS = ['Otomatis', 'Promo Produk', 'Cerita Nusantara', 'Edukasi', 'Dramatis'];

export const StudioToolDrawer: React.FC<StudioToolDrawerProps> = ({
  activeTool,
  project,
  scene,
  sceneIndex,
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
}) => {
  const {
    voices,
    isSpeaking,
    refreshVoices,
    stopPreview,
  } = useDeviceVoices(project.voicePreference);

  const [voiceFilter, setVoiceFilter] = useState<'all' | 'id' | 'wav' | 'mp3' | 'custom'>('all');
  const [customSamplePlaying, setCustomSamplePlaying] = useState(false);
  const [sceneCountDraft, setSceneCountDraft] = useState<string>(String(project.scenes.length));
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean>(() => Boolean(getStoredUserGeminiApiKey()));
  const [geminiKeyDraft, setGeminiKeyDraft] = useState<string>(() => getStoredUserGeminiApiKey());
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const recorderRef = useRef<MicRecorderSession | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);

  useEffect(() => {
    setSceneCountDraft(String(project.scenes.length));
  }, [project.id, project.scenes.length]);

  const uploadVoiceRef = useRef<HTMLInputElement>(null);
  const uploadMusicRef = useRef<HTMLInputElement>(null);
  const musicPreviewElRef = useRef<HTMLAudioElement | null>(null);
  const musicPreviewTimerRef = useRef<number | null>(null);
  const customVoicePreviewElRef = useRef<HTMLAudioElement | null>(null);
  const customVoicePreviewUrlRef = useRef<string | null>(null);

  const sceneAudioUrl = useMediaBlobUrl(scene.audioBlobId);

  const stopCustomSamplePreview = () => {
    if (customVoicePreviewElRef.current) {
      customVoicePreviewElRef.current.pause();
      customVoicePreviewElRef.current = null;
    }
    if (customVoicePreviewUrlRef.current) {
      URL.revokeObjectURL(customVoicePreviewUrlRef.current);
      customVoicePreviewUrlRef.current = null;
    }
    setCustomSamplePlaying(false);
  };

  useEffect(() => {
    return () => {
      if (meterTimerRef.current) window.clearInterval(meterTimerRef.current);
      if (musicPreviewTimerRef.current) window.clearTimeout(musicPreviewTimerRef.current);
      recorderRef.current?.cancel();
      if (musicPreviewElRef.current) {
        musicPreviewElRef.current.pause();
      }
      if (customVoicePreviewElRef.current) {
        customVoicePreviewElRef.current.pause();
      }
      if (customVoicePreviewUrlRef.current) {
        URL.revokeObjectURL(customVoicePreviewUrlRef.current);
      }
    };
  }, []);

  const customVoices = project.customVoices ?? [];
  const selectedCustomVoice = project.voicePreference.customVoiceId
    ? customVoices.find((c) => c.id === project.voicePreference.customVoiceId) ?? null
    : null;
  const selectedPreset = !selectedCustomVoice
    ? findIndonesianPresetById(project.voicePreference.selectedPresetId)
    : null;

  const resolveEngineUriForSlot = (slot: number): string | null => {
    if (voices.length === 0) return null;
    return voices[slot % voices.length]?.voiceURI ?? voices[0].voiceURI;
  };

  const handlePreviewMusicMood = (mood: BackgroundMusicMood) => {
    onUpdateProject((prev) => ({ ...prev, backgroundMusicMood: mood }), true);
    if (musicPreviewElRef.current) {
      musicPreviewElRef.current.pause();
    }
    if (musicPreviewTimerRef.current) {
      window.clearTimeout(musicPreviewTimerRef.current);
    }
    if (mood === 'none' || mood === 'custom') return;

    const blob = getSynthesizedMusicWavBlob(mood);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.volume = Math.max(0.15, project.backgroundMusicVolume ?? 0.25);
    musicPreviewElRef.current = audio;
    audio.play().catch(() => undefined);
    musicPreviewTimerRef.current = window.setTimeout(() => {
      audio.pause();
      URL.revokeObjectURL(url);
    }, 4500);
  };

  const handleUploadCustomMusic = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateAudioFile(file);
    if (err) {
      onNotify('error', 'File musik tidak valid', err);
      return;
    }
    const blobId = createId('bgm');
    await saveMediaBlobToDb({
      id: blobId,
      projectId: project.id,
      kind: 'bg_music',
      mimeType: file.type || 'audio/mpeg',
      name: file.name,
      size: file.size,
      blob: file,
      createdAt: Date.now(),
    });
    onUpdateProject(
      (prev) => ({
        ...prev,
        backgroundMusicMood: 'custom',
        backgroundMusicBlobId: blobId,
        backgroundMusicName: file.name,
      }),
      true,
    );
    await onRefreshMediaBytes(project.id);
    onNotify('success', 'Musik latar berhasil dipasang', file.name);
  };

  const handleStartMic = async () => {
    try {
      const session = await startMicrophoneRecording();
      recorderRef.current = session;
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
        'Gagal mengakses mikrofon',
        err instanceof Error ? err.message : 'Aktifkan izin mikrofon.',
      );
    }
  };

  const handleStopMic = async () => {
    const session = recorderRef.current;
    if (!session) return;
    if (meterTimerRef.current) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    setRecording(false);
    setAudioLevel(0);
    try {
      const recorded = await session.stop();
      recorderRef.current = null;
      const duration = await probeAudioDuration(recorded);
      const blobId = createId('audio');
      const fileName = `Rekaman_A${sceneIndex + 1}.webm`;
      await saveMediaBlobToDb({
        id: blobId,
        projectId: project.id,
        kind: 'scene_audio',
        mimeType: recorded.type || 'audio/webm',
        name: fileName,
        size: recorded.size,
        blob: recorded,
        createdAt: Date.now(),
      });
      onUpdateScene(
        scene.id,
        (sc) => ({
          ...sc,
          audioBlobId: blobId,
          audioName: `${fileName} (${formatBytes(recorded.size)})`,
          audioDurationSec: duration,
          durationSec: duration ? Math.max(1.8, Number(duration.toFixed(1))) : sc.durationSec,
        }),
        true,
      );
      await onRefreshMediaBytes(project.id);
      onNotify('success', `Rekaman Adegan ${sceneIndex + 1} disimpan`);
    } catch (err) {
      onNotify('error', 'Gagal menyimpan rekaman', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSendVoiceChoices = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const addedItems: CustomVoiceItem[] = [];
    const errors: string[] = [];

    for (const file of files) {
      const err = validateAudioFile(file);
      if (err) {
        errors.push(err);
        continue;
      }

      const [duration, estimatedPitch] = await Promise.all([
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

      addedItems.push({
        id: createId('cv'),
        name: cleanName,
        format: detectAudioFormatBadge(file),
        blobId,
        mimeType: file.type || 'audio/mpeg',
        sizeBytes: file.size,
        durationSec: duration,
        estimatedPitchFactor: estimatedPitch,
        createdAt: Date.now(),
      });
    }

    if (addedItems.length === 0) {
      if (errors.length > 0) {
        onNotify('error', 'File suara tidak valid', errors[0]);
      }
      return;
    }

    const activePick = addedItems[0];
    const nextVoicePreference: VoicePreference = {
      ...project.voicePreference,
      customVoiceId: activePick.id,
      selectedPresetId: null,
      voiceURI: resolveEngineUriForSlot(Math.round(activePick.estimatedPitchFactor * 10)),
      voiceName: activePick.name,
      voiceLang: 'id-ID',
      pitch: activePick.estimatedPitchFactor,
    };
    onUpdateProject((prev) => {
      const nextCustom = [...(prev.customVoices ?? []), ...addedItems];
      return {
        ...prev,
        customVoices: nextCustom,
        voicePreference: nextVoicePreference,
      };
    }, true);

    await onRefreshMediaBytes(project.id);
    if (voiceFilter !== 'all' && voiceFilter !== 'custom') {
      setVoiceFilter('custom');
    }
    onNotify(
      'success',
      `${addedItems.length} suara ditambahkan ke pilihan`,
      `Sekarang membacakan narasi memakai karakter suara "${activePick.name}".`,
    );
    void onSelectVoiceAndSpeak({
      scene,
      sceneIndex,
      voicePreferenceOverride: nextVoicePreference,
      syncAllScenes: true,
    });
  };

  const handleDeleteCustomVoice = async (voiceItem: CustomVoiceItem) => {
    if (project.voicePreference.customVoiceId === voiceItem.id) {
      stopCustomSamplePreview();
    }
    await deleteMediaBlobFromDb(voiceItem.blobId);
    onUpdateProject((prev) => {
      const remaining = (prev.customVoices ?? []).filter((c) => c.id !== voiceItem.id);
      const wasSelected = prev.voicePreference.customVoiceId === voiceItem.id;
      const fallbackPreset = INDONESIAN_VOICE_PRESETS[0];
      return {
        ...prev,
        customVoices: remaining,
        voicePreference: wasSelected
          ? {
              ...prev.voicePreference,
              customVoiceId: null,
              selectedPresetId: fallbackPreset.id,
              voiceURI: resolveEngineUriForSlot(fallbackPreset.engineSlot),
              voiceName: fallbackPreset.name,
              voiceLang: fallbackPreset.lang,
              rate: fallbackPreset.rate,
              pitch: fallbackPreset.pitch,
            }
          : prev.voicePreference,
      };
    }, true);
    await onRefreshMediaBytes(project.id);
    onNotify('info', `Suara "${voiceItem.name}" dihapus dari pilihan`);
  };

  const handleAssignCustomVoiceToCurrentScene = async (voiceItem: CustomVoiceItem) => {
    const rec = await getMediaBlobFromDb(voiceItem.blobId);
    if (!rec) {
      onNotify('error', 'File suara tidak ditemukan', 'Unggah ulang file suara melalui Kirim Suara.');
      return;
    }
    const newBlobId = createId('audio');
    await saveMediaBlobToDb({
      id: newBlobId,
      projectId: project.id,
      kind: 'scene_audio',
      mimeType: rec.mimeType,
      name: rec.name,
      size: rec.size,
      blob: rec.blob,
      createdAt: Date.now(),
    });
    onUpdateScene(
      scene.id,
      (sc) => ({
        ...sc,
        audioBlobId: newBlobId,
        audioName: `${voiceItem.name} (${formatBytes(voiceItem.sizeBytes)})`,
        audioDurationSec: voiceItem.durationSec,
        durationSec: voiceItem.durationSec
          ? Math.max(1.8, Number(voiceItem.durationSec.toFixed(1)))
          : sc.durationSec,
      }),
      true,
    );
    await onRefreshMediaBytes(project.id);
    onNotify('success', `Suara "${voiceItem.name}" dipasang ke Adegan ${sceneIndex + 1}`);
  };

  const handleAssignAllCustomVoicesSequentially = async () => {
    if (customVoices.length === 0) return;
    let assigned = 0;
    const updatedMap: Record<
      string,
      { blobId: string; name: string; durationSec: number | null }
    > = {};

    const limit = Math.min(project.scenes.length, customVoices.length);
    for (let i = 0; i < limit; i += 1) {
      const targetScene = project.scenes[i];
      const vItem = customVoices[i];
      const rec = await getMediaBlobFromDb(vItem.blobId);
      if (!rec) continue;
      const newBlobId = createId('audio');
      await saveMediaBlobToDb({
        id: newBlobId,
        projectId: project.id,
        kind: 'scene_audio',
        mimeType: rec.mimeType,
        name: rec.name,
        size: rec.size,
        blob: rec.blob,
        createdAt: Date.now(),
      });
      updatedMap[targetScene.id] = {
        blobId: newBlobId,
        name: `${vItem.name} (${formatBytes(vItem.sizeBytes)})`,
        durationSec: vItem.durationSec,
      };
      assigned += 1;
    }

    onUpdateProject(
      (prev) => ({
        ...prev,
        scenes: prev.scenes.map((sc) => {
          const item = updatedMap[sc.id];
          if (!item) return sc;
          return {
            ...sc,
            audioBlobId: item.blobId,
            audioName: item.name,
            audioDurationSec: item.durationSec,
            durationSec: item.durationSec
              ? Math.max(1.8, Number(item.durationSec.toFixed(1)))
              : sc.durationSec,
          };
        }),
      }),
      true,
    );
    await onRefreshMediaBytes(project.id);
    onNotify(
      'success',
      `${assigned} suara tambahan dipasang berurutan ke Adegan 1–${assigned}`,
    );
  };

  const handleTestVoice = async () => {
    if (isSpeakingAudio || isSpeaking || customSamplePlaying) {
      onStopVoiceAudio();
      stopPreview();
      stopCustomSamplePreview();
      return;
    }

    stopCustomSamplePreview();
    await onSelectVoiceAndSpeak({
      scene,
      sceneIndex,
      voicePreferenceOverride: project.voicePreference,
      syncAllScenes: false,
    });
  };

  if (activeTool === 'teks') {
    const parsedSceneCount = Math.max(
      1,
      Math.min(60, parseInt(sceneCountDraft || String(project.scenes.length), 10) || 1),
    );

    return (
      <section className="studio-card page-stack">
        <div className="studio-card-header" style={{ marginBottom: 2 }}>
          <h2 className="card-title">
            <Sparkles size={18} color="#4ade80" />
            <span>Teks &amp; Narasi Otomatis</span>
          </h2>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="ai-prompt-input">
            Topik Cerita / Promo Produk
          </label>
          <textarea
            id="ai-prompt-input"
            className="textarea-control"
            style={{ minHeight: 74 }}
            placeholder="Contoh: Legenda Malin Kundang sedih / Promo Kopi Susu Gula Aren..."
            value={project.aiPrompt ?? ''}
            onChange={(e) =>
              onUpdateProject((prev) => ({ ...prev, aiPrompt: e.target.value }))
            }
          />
        </div>

        <div className="segmented-pills">
          {STYLE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`scene-chip ${(project.aiStylePreset ?? 'Otomatis') === preset ? 'active' : ''}`}
              onClick={() =>
                onUpdateProject((prev) => ({ ...prev, aiStylePreset: preset }), true)
              }
            >
              {preset}
            </button>
          ))}
        </div>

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
            <span>
              {aiBusy
                ? busyStatus || 'Membuat Teks Otomatis...'
                : `Buat Narasi & Subtitle Otomatis (${parsedSceneCount} Adegan)`}
            </span>
          </button>

          <label className="scene-count-cut-box" htmlFor="drawer-scene-cut-count">
            <span className="scene-count-cut-label">Potong</span>
            <input
              id="drawer-scene-cut-count"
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

        {(onSmartMatchImages || onFitDurations) && (
          <div className="row-wrap" style={{ gap: 8 }}>
            {onSmartMatchImages && (
              <button
                type="button"
                className="btn btn-sm btn-cyan"
                style={{ flex: '1 1 190px' }}
                disabled={aiBusy || ttsBusy}
                onClick={() => void onSmartMatchImages()}
              >
                <Sparkles size={14} />
                <span>Cocokkan Gambar &amp; Durasi Pintar</span>
              </button>
            )}
            {onFitDurations && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={aiBusy || ttsBusy}
                onClick={onFitDurations}
              >
                <Check size={14} color="#4ade80" />
                <span>Paskan Durasi ke Narasi</span>
              </button>
            )}
          </div>
        )}

        <div className="divider" />

        <div className="field-group">
          <label className="field-label" htmlFor="scene-narration-edit">
            <span>Narasi Suara • Adegan {sceneIndex + 1}</span>
          </label>
          <textarea
            id="scene-narration-edit"
            className="textarea-control"
            style={{ minHeight: 82 }}
            value={scene.narrationText}
            placeholder="Teks yang akan dibacakan suara otomatis..."
            onChange={(e) =>
              onUpdateScene(scene.id, (sc) => ({
                ...sc,
                narrationText: e.target.value,
                subtitleText: sc.subtitleText || e.target.value,
              }))
            }
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="scene-subtitle-edit">
            <span>Subtitle di Video • Adegan {sceneIndex + 1}</span>
          </label>
          <input
            id="scene-subtitle-edit"
            type="text"
            className="input-control"
            value={scene.subtitleText}
            placeholder="Teks subtitle yang muncul di layar video..."
            onChange={(e) =>
              onUpdateScene(scene.id, (sc) => ({
                ...sc,
                subtitleText: e.target.value,
              }))
            }
          />
        </div>
      </section>
    );
  }

  if (activeTool === 'suara') {
    const totalChoices = INDONESIAN_VOICE_PRESETS.length + customVoices.length;
    const wavCount = customVoices.filter((c) => c.format === 'WAV').length;
    const mp3Count = customVoices.filter((c) => c.format === 'MP3').length;

    const showPresets = voiceFilter === 'all' || voiceFilter === 'id';
    const filteredCustomVoices = customVoices.filter((cv) => {
      if (voiceFilter === 'id') return false;
      if (voiceFilter === 'wav') return cv.format === 'WAV';
      if (voiceFilter === 'mp3') return cv.format === 'MP3';
      return true;
    });

    const textScenes = project.scenes.filter((s) =>
      Boolean((s.narrationText || s.subtitleText || '').trim()),
    );
    const filledAudioCount = textScenes.filter((s) => Boolean(s.audioBlobId)).length;
    const missingAudioCount = Math.max(0, textScenes.length - filledAudioCount);
    const activeSceneHasText = Boolean((scene.narrationText || scene.subtitleText || '').trim());
    const allVoicesFilled = textScenes.length > 0 && missingAudioCount === 0;

    return (
      <section className="studio-card page-stack">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h2 className="card-title" style={{ color: '#4ade80' }}>
              Suara Narasi Indonesia ({totalChoices})
            </h2>
          </div>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm btn-gold"
              onClick={() => uploadVoiceRef.current?.click()}
            >
              <Upload size={14} />
              <span>Kirim Suara</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={ttsBusy}
              onClick={() => void handleTestVoice()}
            >
              <Volume2 size={14} color="#4ade80" />
              <span>{isSpeakingAudio || isSpeaking || customSamplePlaying ? 'Stop' : 'Tes'}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={refreshVoices}
              aria-label="Muat ulang mesin suara Indonesia"
            >
              <RefreshCw size={14} />
            </button>
          </div>
          <input
            ref={uploadVoiceRef}
            type="file"
            accept="audio/*"
            multiple
            style={{ display: 'none' }}
            onChange={handleSendVoiceChoices}
          />
        </div>

        <div className="segmented-pills" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`scene-chip ${voiceFilter === 'all' ? 'active' : ''}`}
            onClick={() => setVoiceFilter('all')}
          >
            Semua ({totalChoices})
          </button>
          <button
            type="button"
            className={`scene-chip ${voiceFilter === 'id' ? 'active' : ''}`}
            onClick={() => setVoiceFilter('id')}
          >
            Indonesia ({INDONESIAN_VOICE_PRESETS.length})
          </button>
          <button
            type="button"
            className={`scene-chip ${voiceFilter === 'wav' ? 'active' : ''}`}
            onClick={() => setVoiceFilter('wav')}
          >
            WAV ({wavCount})
          </button>
          <button
            type="button"
            className={`scene-chip ${voiceFilter === 'mp3' ? 'active' : ''}`}
            onClick={() => setVoiceFilter('mp3')}
          >
            MP3 ({mp3Count})
          </button>
          <button
            type="button"
            className={`scene-chip ${voiceFilter === 'custom' ? 'active' : ''}`}
            onClick={() => setVoiceFilter('custom')}
          >
            Tambahan ({customVoices.length})
          </button>
        </div>

        {(onSynthesizeSceneVoice || onSynthesizeAllVoices) && (
          <div
            className="scene-card-item"
            style={{
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              borderColor: allVoicesFilled ? 'rgba(74, 222, 128, 0.35)' : 'rgba(251, 191, 36, 0.35)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span
                className={`badge ${allVoicesFilled ? 'badge-success' : 'badge-amber'}`}
                style={{ fontSize: '0.73rem' }}
              >
                Suara Terisi: {filledAudioCount} / {textScenes.length || project.scenes.length} Adegan
              </span>
              {!isAndroidNativeBridgeAvailable() && getLastWebTtsEngineUsed() && (
                <span className="badge badge-cyan" style={{ fontSize: '0.7rem' }}>
                  {formatWebTtsEngineLabel(getLastWebTtsEngineUsed())}
                </span>
              )}
              {ttsBusy && (
                <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                  {busyStatus || 'Membuat audio suara...'}
                </span>
              )}
            </div>

            <div className="row-wrap" style={{ gap: 8 }}>
              {ttsBusy ? (
                onCancelTts && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={onCancelTts}
                  >
                    <Square size={13} />
                    <span>Batalkan</span>
                  </button>
                )
              ) : (
                <>
                  {onSynthesizeSceneVoice && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!activeSceneHasText}
                      onClick={() =>
                        void onSynthesizeSceneVoice(
                          scene,
                          sceneIndex,
                          undefined,
                          project.voicePreference,
                        )
                      }
                    >
                      <Volume2 size={14} color="#4ade80" />
                      <span>
                        {scene.audioBlobId
                          ? `Buat Ulang Adegan ${sceneIndex + 1}`
                          : `Isi Suara Adegan ${sceneIndex + 1}`}
                      </span>
                    </button>
                  )}
                  {onSynthesizeAllVoices && (
                    <button
                      type="button"
                      className={`btn btn-sm ${missingAudioCount > 0 ? 'btn-primary' : ''}`}
                      disabled={textScenes.length === 0}
                      onClick={() =>
                        void onSynthesizeAllVoices(
                          project.scenes,
                          project.voicePreference,
                          { onlyMissing: missingAudioCount > 0 },
                        )
                      }
                    >
                      <Sparkles size={14} />
                      <span>
                        {missingAudioCount > 0
                          ? `Isi Semua Suara (${missingAudioCount})`
                          : `Buat Ulang Semua (${textScenes.length})`}
                      </span>
                    </button>
                  )}
                  {!isAndroidNativeBridgeAvailable() && (
                    <button
                      type="button"
                      className={`btn btn-sm ${hasGeminiKey ? '' : 'btn-gold'}`}
                      onClick={() => setShowKeyForm((prev) => !prev)}
                    >
                      <KeyRound size={13} />
                      <span>{hasGeminiKey ? 'Kunci AI Aktif' : 'Atur Kunci AI'}</span>
                    </button>
                  )}
                </>
              )}
            </div>

            {!isAndroidNativeBridgeAvailable() && showKeyForm && (
              <div
                style={{
                  borderTop: '1px solid rgba(148, 163, 184, 0.2)',
                  paddingTop: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  Jika suara AI dibatasi di domain browser ini, masukkan Kunci Gemini AI gratis dari{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#22d3ee', textDecoration: 'underline' }}
                  >
                    aistudio.google.com/apikey
                  </a>
                  . Kunci hanya disimpan lokal di laptop Anda.
                </span>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <input
                    type="password"
                    className="input-control"
                    style={{ flex: '1 1 200px', minWidth: 160, fontSize: '0.8rem', padding: '7px 10px' }}
                    placeholder="Tempel AIza... di sini"
                    value={geminiKeyDraft}
                    onChange={(e) => setGeminiKeyDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      const trimmed = geminiKeyDraft.trim();
                      if (!trimmed) {
                        onNotify('warning', 'Masukkan Kunci Gemini AI terlebih dahulu');
                        return;
                      }
                      setStoredUserGeminiApiKey(trimmed);
                      setHasGeminiKey(true);
                      setShowKeyForm(false);
                      onNotify(
                        'success',
                        'Kunci Gemini AI tersimpan!',
                        'Semua 12 suara Indonesia AI siap dipakai langsung di browser ini.',
                      );
                      if (onSynthesizeAllVoices && textScenes.length > 0) {
                        void onSynthesizeAllVoices(
                          project.scenes,
                          project.voicePreference,
                          { onlyMissing: missingAudioCount > 0 },
                        );
                      }
                    }}
                  >
                    <Check size={13} />
                    <span>Simpan &amp; Isi</span>
                  </button>
                  {hasGeminiKey && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        clearStoredUserGeminiApiKey();
                        setGeminiKeyDraft('');
                        setHasGeminiKey(false);
                        onNotify('info', 'Kunci Gemini AI dihapus dari browser ini');
                      }}
                    >
                      <Trash2 size={13} />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {!showPresets && filteredCustomVoices.length === 0 ? (
          <div className="alert-banner alert-info">
            <span>
              Belum ada suara di kategori ini. Tekan tombol <strong>Kirim Suara</strong> (bisa pilih 1 atau 10+ file sekaligus) untuk menambahkan pilihan suara Anda.
            </span>
          </div>
        ) : (
          <div className="voice-cards-row">
            {filteredCustomVoices.map((cv) => {
              const selected = project.voicePreference.customVoiceId === cv.id;
              return (
                <div
                  key={cv.id}
                  className={`voice-option-card ${selected ? 'selected' : ''}`}
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, cursor: 'pointer' }}
                  onClick={() => {
                    stopCustomSamplePreview();
                    const nextPref: VoicePreference = {
                      ...project.voicePreference,
                      customVoiceId: cv.id,
                      selectedPresetId: null,
                      voiceURI: resolveEngineUriForSlot(
                        Math.round(cv.estimatedPitchFactor * 10),
                      ),
                      voiceName: cv.name,
                      voiceLang: 'id-ID',
                      pitch: cv.estimatedPitchFactor,
                    };
                    onUpdateProject(
                      (prev) => ({
                        ...prev,
                        voicePreference: nextPref,
                      }),
                      true,
                    );
                    void onSelectVoiceAndSpeak({
                      scene,
                      sceneIndex,
                      voicePreferenceOverride: nextPref,
                      syncAllScenes: true,
                    });
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <strong
                      style={{
                        fontSize: '0.84rem',
                        color: '#f3faf6',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {cv.name}
                    </strong>
                    <button
                      type="button"
                      aria-label={`Hapus suara ${cv.name}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void handleDeleteCustomVoice(cv);
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#f87171',
                        cursor: 'pointer',
                        padding: 2,
                        display: 'inline-flex',
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                    Tambahan • {cv.format} • {cv.durationSec ? `${cv.durationSec.toFixed(1)} dtk` : formatBytes(cv.sizeBytes)}
                  </span>
                </div>
              );
            })}

            {showPresets &&
              INDONESIAN_VOICE_PRESETS.map((preset) => {
                const selected = selectedPreset?.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`voice-option-card ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      stopCustomSamplePreview();
                      const nextPref: VoicePreference = {
                        ...project.voicePreference,
                        customVoiceId: null,
                        selectedPresetId: preset.id,
                        voiceURI: resolveEngineUriForSlot(preset.engineSlot),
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
                      void onSelectVoiceAndSpeak({
                        scene,
                        sceneIndex,
                        voicePreferenceOverride: nextPref,
                        syncAllScenes: true,
                      });
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <strong
                        style={{
                          fontSize: '0.84rem',
                          color: '#f3faf6',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {preset.name}
                      </strong>
                      <Volume2 size={14} color={selected ? '#4ade80' : '#6c8378'} />
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                      {preset.genderLabel} • id-ID • {preset.role}
                    </span>
                  </button>
                );
              })}
          </div>
        )}

        {selectedCustomVoice && (
          <div className="alert-banner alert-info" style={{ flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: '0.78rem' }}>
              Suara aktif: <strong>{selectedCustomVoice.name}</strong> ({selectedCustomVoice.format})
            </span>
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-sm btn-gold"
                onClick={() => void handleAssignCustomVoiceToCurrentScene(selectedCustomVoice)}
              >
                <Check size={14} />
                <span>Pakai File Asli di Adegan {sceneIndex + 1}</span>
              </button>
              {customVoices.length > 1 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleAssignAllCustomVoicesSequentially()}
                >
                  <span>
                    Pasang {Math.min(customVoices.length, project.scenes.length)} Suara Berurutan ke Adegan
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="field-group">
            <label className="field-label">
              <span>Kecepatan Suara</span>
              <strong>{project.voicePreference.rate.toFixed(1)}×</strong>
            </label>
            <input
              type="range"
              min={0.7}
              max={1.5}
              step={0.1}
              className="range-control"
              value={project.voicePreference.rate}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  voicePreference: { ...prev.voicePreference, rate: Number(e.target.value) },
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
              min={0.7}
              max={1.4}
              step={0.1}
              className="range-control"
              value={project.voicePreference.pitch}
              onChange={(e) =>
                onUpdateProject((prev) => ({
                  ...prev,
                  voicePreference: { ...prev.voicePreference, pitch: Number(e.target.value) },
                }))
              }
            />
          </div>
        </div>

        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
            {ttsBusy ? busyStatus || 'Membacakan suara...' : ''}
          </span>

          {!recording ? (
            <button type="button" className="btn btn-sm" onClick={handleStartMic}>
              <Mic size={15} />
              <span>Rekam Sendiri</span>
            </button>
          ) : (
            <button type="button" className="btn btn-sm btn-danger" onClick={handleStopMic}>
              <Square size={14} />
              <span>Selesai ({formatDuration(recordSeconds)}) • {Math.round(audioLevel * 100)}%</span>
            </button>
          )}
        </div>

        {scene.audioBlobId && sceneAudioUrl.url && (
          <div className="scene-card-item" style={{ padding: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#4ade80' }}>
                Audio Aktif Adegan {sceneIndex + 1}: {scene.audioName}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() =>
                  onUpdateScene(
                    scene.id,
                    (sc) => ({ ...sc, audioBlobId: null, audioName: null, audioDurationSec: null }),
                    true,
                  )
                }
              >
                <Trash2 size={13} />
              </button>
            </div>
            <audio controls src={sceneAudioUrl.url} style={{ width: '100%' }} />
          </div>
        )}
      </section>
    );
  }

  if (activeTool === 'musik') {
    const activeMood = project.backgroundMusicMood ?? 'none';
    const bgVol = project.backgroundMusicVolume ?? 0.22;

    return (
      <section className="studio-card page-stack">
        <div className="studio-card-header" style={{ marginBottom: 4 }}>
          <h2 className="card-title">
            <Music size={18} color="#4ade80" />
            <span>Musik Latar Video</span>
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-gold"
            onClick={() => uploadMusicRef.current?.click()}
          >
            <Upload size={14} />
            <span>Unggah Musik</span>
          </button>
          <input
            ref={uploadMusicRef}
            type="file"
            accept="audio/*"
            style={{ display: 'none' }}
            onChange={handleUploadCustomMusic}
          />
        </div>

        <div className="segmented-pills" style={{ flexWrap: 'wrap' }}>
          {MUSIC_MOOD_OPTIONS.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`scene-chip ${activeMood === m.id ? 'active' : ''}`}
              onClick={() => handlePreviewMusicMood(m.id)}
            >
              {m.label}
            </button>
          ))}
          {project.backgroundMusicBlobId && (
            <button
              type="button"
              className={`scene-chip ${activeMood === 'custom' ? 'active' : ''}`}
              onClick={() =>
                onUpdateProject((prev) => ({ ...prev, backgroundMusicMood: 'custom' }), true)
              }
            >
              Sendiri: {project.backgroundMusicName || 'Musik'}
            </button>
          )}
        </div>

        <div className="field-group">
          <label className="field-label">
            <span>Volume Musik Latar (Agar Narasi Tetap Jelas)</span>
            <strong>{Math.round(bgVol * 100)}%</strong>
          </label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            className="range-control"
            value={bgVol}
            onChange={(e) =>
              onUpdateProject((prev) => ({
                ...prev,
                backgroundMusicVolume: Number(e.target.value),
              }))
            }
          />
        </div>
      </section>
    );
  }

  if (activeTool === 'rasio') {
    const ratios: Array<{ id: AspectRatio; title: string; subtitle: string }> = [
      { id: '16:9', title: '16:9', subtitle: 'YouTube / Lanskap' },
      { id: '9:16', title: '9:16', subtitle: 'Shorts / Reels / TikTok' },
      { id: '1:1', title: '1:1', subtitle: 'Feed / Persegi' },
    ];

    return (
      <section className="studio-card page-stack">
        <h2 className="card-title" style={{ color: '#4ade80' }}>
          Ukuran Layar Video
        </h2>
        <div className="ratio-card-grid">
          {ratios.map((r) => {
            const active = project.aspectRatio === r.id;
            return (
              <button
                key={r.id}
                type="button"
                className={`ratio-card-btn ${active ? 'active' : ''}`}
                onClick={() => onUpdateProject((prev) => ({ ...prev, aspectRatio: r.id }), true)}
              >
                <span
                  style={{
                    width: r.id === '16:9' ? 24 : r.id === '9:16' ? 14 : 20,
                    height: r.id === '16:9' ? 15 : r.id === '9:16' ? 24 : 20,
                    border: `2px solid ${active ? '#22c55e' : '#6c8378'}`,
                    borderRadius: 4,
                    flexShrink: 0,
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>{r.title}</div>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                    {r.subtitle}
                  </div>
                </div>
                {active && <Check size={16} color="#22c55e" style={{ marginLeft: 'auto' }} />}
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  if (activeTool === 'kolase') {
    return (
      <KolasePage
        project={project}
        onUpdateProject={onUpdateProject}
        onRefreshMediaBytes={onRefreshMediaBytes}
        onNotify={onNotify}
      />
    );
  }

  // activeTool === 'gaya'
  return (
    <section className="studio-card page-stack">
      <div className="studio-card-header" style={{ marginBottom: 4 }}>
        <h2 className="card-title" style={{ color: '#4ade80' }}>
          Tampilan &amp; Gerakan Kamera
        </h2>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            onUpdateProject(
              (prev) => ({
                ...prev,
                scenes: prev.scenes.map((sc, idx) => {
                  const preset = getPresetMotionEndpoints(scene.motionType, idx + 1);
                  return {
                    ...sc,
                    imageFit: scene.imageFit,
                    imageScale: 1,
                    imageOffsetX: 0,
                    imageOffsetY: 0,
                    motionType: scene.motionType,
                    motionSpeed: scene.motionSpeed,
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
            onNotify('success', 'Tampilan & gerakan diterapkan ke semua adegan');
          }}
        >
          Terapkan Semua
        </button>
      </div>

      {/* Mode Pas Gambar: selalu memudahkan pengguna melihat potongan utuh tanpa zoom berlebih */}
      <div className="field-group" style={{ gap: 6 }}>
        <div className="field-label">
          <span>Pas Gambar di Bingkai</span>
          <strong style={{ color: scene.imageFit === 'contain' ? '#4ade80' : '#fbbf24' }}>
            {scene.imageFit === 'contain' ? 'Utuh Tanpa Potong' : 'Penuhi Bingkai'}
          </strong>
        </div>
        <div className="grid-2" style={{ gap: 8 }}>
          <button
            type="button"
            className={`scene-chip ${scene.imageFit === 'contain' ? 'active' : ''}`}
            style={{ justifyContent: 'center', minHeight: 38 }}
            onClick={() =>
              onUpdateScene(
                scene.id,
                (sc) => ({
                  ...sc,
                  imageFit: 'contain',
                  imageScale: 1,
                  imageOffsetX: 0,
                  imageOffsetY: 0,
                }),
                true,
              )
            }
          >
            Utuh Tanpa Potong
          </button>
          <button
            type="button"
            className={`scene-chip ${scene.imageFit === 'cover' ? 'active' : ''}`}
            style={{ justifyContent: 'center', minHeight: 38 }}
            onClick={() =>
              onUpdateScene(
                scene.id,
                (sc) => ({
                  ...sc,
                  imageFit: 'cover',
                  imageScale: 1,
                  imageOffsetX: 0,
                  imageOffsetY: 0,
                }),
                true,
              )
            }
          >
            Penuhi Bingkai
          </button>
        </div>
      </div>

      <div className="segmented-pills" style={{ flexWrap: 'wrap' }}>
        {MOTION_OPTIONS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`scene-chip ${scene.motionType === m.id ? 'active' : ''}`}
            onClick={() => {
              const preset = getPresetMotionEndpoints(m.id as MotionType, sceneIndex + 1);
              onUpdateScene(
                scene.id,
                (sc) => ({
                  ...sc,
                  imageScale: 1,
                  imageOffsetX: 0,
                  imageOffsetY: 0,
                  motionType: m.id as MotionType,
                  motionStartScale: preset.startScale,
                  motionStartX: preset.startX,
                  motionStartY: preset.startY,
                  motionEndScale: preset.endScale,
                  motionEndX: preset.endX,
                  motionEndY: preset.endY,
                }),
                true,
              );
            }}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="field-group">
          <label className="field-label">
            <span>Kecepatan Gerak</span>
            <strong>{scene.motionSpeed.toFixed(1)}×</strong>
          </label>
          <input
            type="range"
            min={0.5}
            max={2.2}
            step={0.1}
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

        <div className="field-group">
          <label className="field-label">
            <span>Durasi Adegan {sceneIndex + 1}</span>
            <strong>{scene.durationSec.toFixed(1)} dtk</strong>
          </label>
          <input
            type="range"
            min={1.5}
            max={20}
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
        </div>
      </div>

      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          Gerak aktif: <strong>{getMotionLabel(scene.motionType, sceneIndex + 1)}</strong>
        </span>
      </div>
    </section>
  );
};
