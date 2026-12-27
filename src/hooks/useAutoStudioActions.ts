import { useCallback, useEffect, useRef, useState } from 'react';
import type { SceneItem, StudioProject, ToastLevel, VoicePreference } from '../types/studio';
import {
  generateGeminiAutoNarration,
  getAndroidTtsVoices,
  isAndroidNativeBridgeAvailable,
  isGeminiAiBridgeAvailable,
  resizeImageBlobToJpegBase64,
  stopAndroidTtsPreview,
  synthesizeSpeechAudioWav,
} from '../services/aiStudioBridge';
import { getMediaBlobFromDb, saveMediaBlobToDb } from '../services/projectDb';
import {
  isAllWebTtsBlocked,
  synthesizeWebSpeechAudioWav,
} from '../services/webTtsService';
import { createId, formatBytes } from '../utils/format';
import {
  findIndonesianPresetById,
  resolveGeminiVoiceForSlot,
} from '../utils/indonesianVoices';
import { clampSceneCount, resizeScenesToCount } from '../utils/sceneResize';
import { applySmartDurationsToScenes } from '../utils/sceneDuration';
import { smartMatchImagesAndDurations } from '../services/smartSceneMatcher';

export interface AutoStudioProgress {
  active: boolean;
  label: string;
}

async function resolveTtsSynthesisParams(
  project: StudioProject,
  preferenceOverride?: VoicePreference,
): Promise<{
  voiceURI: string | null;
  geminiVoice: string;
  rate: number;
  pitch: number;
  label: string;
}> {
  const pref = preferenceOverride ?? project.voicePreference;
  const customVoice = pref.customVoiceId
    ? (project.customVoices ?? []).find((c) => c.id === pref.customVoiceId)
    : undefined;
  const preset = findIndonesianPresetById(pref.selectedPresetId);

  const geminiVoice = customVoice
    ? resolveGeminiVoiceForSlot(Math.round(customVoice.estimatedPitchFactor * 10))
    : preset.geminiVoice;

  let voiceURI = pref.voiceURI ?? null;
  if (!voiceURI && isAndroidNativeBridgeAvailable()) {
    try {
      const nativeVoices = await getAndroidTtsVoices();
      const idVoices = nativeVoices.filter((v) => v.lang.toLowerCase().startsWith('id'));
      if (idVoices.length > 0) {
        const slot = customVoice
          ? Math.round(customVoice.estimatedPitchFactor * 10) % idVoices.length
          : preset.engineSlot % idVoices.length;
        voiceURI = idVoices[slot]?.voiceURI ?? idVoices[0].voiceURI;
      }
    } catch {
      // ignore if native voice list unavailable
    }
  }

  return {
    voiceURI,
    geminiVoice,
    rate: pref.rate || preset.rate,
    pitch: pref.pitch || customVoice?.estimatedPitchFactor || preset.pitch,
    label: pref.voiceName || customVoice?.name || preset.name,
  };
}

async function synthesizeVoiceAudioUnified(params: {
  text: string;
  voiceURI: string | null;
  rate: number;
  pitch: number;
  geminiVoice: string;
  allowGemini?: boolean;
}): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {
  if (isAndroidNativeBridgeAvailable()) {
    return synthesizeSpeechAudioWav({
      text: params.text,
      voiceName: params.voiceURI,
      rate: params.rate,
      pitch: params.pitch,
      geminiVoice: params.geminiVoice,
      allowGemini: params.allowGemini ?? true,
    });
  }
  return synthesizeWebSpeechAudioWav({
    text: params.text,
    geminiVoice: params.geminiVoice,
    rate: params.rate,
    pitch: params.pitch,
    languageCode: 'id-ID',
  });
}

function speakBrowserPreviewFallback(
  text: string,
  params: { voiceURI: string | null; rate: number; pitch: number },
  onStart: () => void,
  onDone: () => void,
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    const rawVoices = window.speechSynthesis.getVoices();
    const chosen =
      (params.voiceURI ? rawVoices.find((v) => v.voiceURI === params.voiceURI) : undefined) ??
      rawVoices.find((v) => v.lang.toLowerCase().startsWith('id')) ??
      rawVoices[0];
    if (!chosen) return false;
    const utt = new SpeechSynthesisUtterance(text);
    utt.voice = chosen;
    utt.lang = chosen.lang;
    utt.rate = params.rate;
    utt.pitch = params.pitch;
    utt.onstart = onStart;
    utt.onend = onDone;
    utt.onerror = onDone;
    window.speechSynthesis.speak(utt);
    return true;
  } catch {
    return false;
  }
}

export function useAutoStudioActions(params: {
  project: StudioProject | null;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onUpdateScene: (
    sceneId: string,
    updater: (sc: SceneItem) => SceneItem,
    immediate?: boolean,
  ) => void;
  onRefreshMediaBytes: (projectId: string) => Promise<void>;
  onNotify: (level: ToastLevel, title: string, detail?: string) => void;
}) {
  const { project, onUpdateProject, onUpdateScene, onRefreshMediaBytes, onNotify } = params;
  const [aiBusy, setAiBusy] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [isSpeakingAudio, setIsSpeakingAudio] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');

  const previewAudioElRef = useRef<HTMLAudioElement | null>(null);
  const previewAudioUrlRef = useRef<string | null>(null);
  const selectionSeqRef = useRef(0);

  const stopVoiceAudioPlayback = useCallback(() => {
    stopAndroidTtsPreview();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (previewAudioElRef.current) {
      previewAudioElRef.current.pause();
      previewAudioElRef.current = null;
    }
    if (previewAudioUrlRef.current) {
      URL.revokeObjectURL(previewAudioUrlRef.current);
      previewAudioUrlRef.current = null;
    }
    setIsSpeakingAudio(false);
  }, []);

  const cancelTtsBatch = useCallback(() => {
    selectionSeqRef.current += 1;
    stopVoiceAudioPlayback();
    setTtsBusy(false);
    setStatusLabel('');
  }, [stopVoiceAudioPlayback]);

  useEffect(() => {
    return () => {
      stopVoiceAudioPlayback();
    };
  }, [stopVoiceAudioPlayback]);

  const playWavBlobAloud = useCallback(
    (blob: Blob) => {
      stopVoiceAudioPlayback();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      previewAudioUrlRef.current = url;
      previewAudioElRef.current = audio;
      setIsSpeakingAudio(true);
      audio.onended = () => stopVoiceAudioPlayback();
      audio.onerror = () => stopVoiceAudioPlayback();
      audio.play().catch((err) => {
        stopVoiceAudioPlayback();
        onNotify(
          'warning',
          'Gagal memutar suara narasi',
          err instanceof Error ? err.message : undefined,
        );
      });
    },
    [onNotify, stopVoiceAudioPlayback],
  );

  const synthesizeVoiceWavForScene = useCallback(
    async (
      scene: SceneItem,
      sceneIndex: number,
      overrideText?: string,
      voicePreferenceOverride?: VoicePreference,
    ): Promise<boolean> => {
      if (!project) return false;
      const text = (overrideText ?? scene.narrationText ?? scene.subtitleText ?? '').trim();
      if (!text) {
        onNotify(
          'warning',
          `Adegan ${sceneIndex + 1} belum memiliki teks`,
          'Isi teks narasi atau tekan Buat Teks Otomatis terlebih dahulu.',
        );
        return false;
      }

      setTtsBusy(true);
      setStatusLabel(`Membuat suara Indonesia Adegan ${sceneIndex + 1}...`);
      try {
        const ttsParams = await resolveTtsSynthesisParams(project, voicePreferenceOverride);
        const res = await synthesizeVoiceAudioUnified({
          text,
          voiceURI: ttsParams.voiceURI,
          rate: ttsParams.rate,
          pitch: ttsParams.pitch,
          geminiVoice: ttsParams.geminiVoice,
          allowGemini: true,
        });

        const blobId = createId('tts');
        const fileName = `Suara_Otomatis_A${sceneIndex + 1}.wav`;
        await saveMediaBlobToDb({
          id: blobId,
          projectId: project.id,
          kind: 'scene_audio',
          mimeType: res.mimeType,
          name: fileName,
          size: res.blob.size,
          blob: res.blob,
          createdAt: Date.now(),
        });

        const syncedDuration = Math.max(2, Number((res.durationSec + 0.35).toFixed(1)));
        onUpdateScene(
          scene.id,
          (sc) => ({
            ...sc,
            audioBlobId: blobId,
            audioName: `${ttsParams.label} (${formatBytes(res.blob.size)})`,
            audioDurationSec: res.durationSec,
            durationSec: syncedDuration,
          }),
          true,
        );
        await onRefreshMediaBytes(project.id);
        onNotify('success', `Suara Adegan ${sceneIndex + 1} siap!`, ttsParams.label);
        return true;
      } catch (err) {
        onNotify(
          'error',
          `Gagal membuat suara Adegan ${sceneIndex + 1}`,
          err instanceof Error ? err.message : undefined,
        );
        return false;
      } finally {
        setTtsBusy(false);
        setStatusLabel('');
      }
    },
    [onNotify, onRefreshMediaBytes, onUpdateScene, project],
  );

  const synthesizeVoiceWavForAllScenes = useCallback(
    async (
      scenesOverride?: SceneItem[],
      voicePreferenceOverride?: VoicePreference,
      options?: { onlyMissing?: boolean },
    ): Promise<number> => {
      if (!project) return 0;
      const targetScenes = scenesOverride ?? project.scenes;
      const onlyMissing = options?.onlyMissing ?? false;
      const seq = ++selectionSeqRef.current;

      const eligibleIndices: number[] = [];
      for (let i = 0; i < targetScenes.length; i += 1) {
        const sc = targetScenes[i];
        const text = (sc.narrationText || sc.subtitleText).trim();
        if (!text) continue;
        if (sc.audioName?.startsWith('Rekaman_')) continue;
        if (onlyMissing && sc.audioBlobId) continue;
        eligibleIndices.push(i);
      }

      if (eligibleIndices.length === 0) {
        if (onlyMissing) {
          onNotify('info', 'Semua adegan berteks sudah terisi suara');
        } else {
          onNotify('warning', 'Belum ada teks narasi untuk dibacakan');
        }
        return 0;
      }

      setTtsBusy(true);
      let successCount = 0;
      let stoppedByError: string | null = null;
      try {
        const isNative = isAndroidNativeBridgeAvailable();
        const allowGeminiForBatch = isNative ? targetScenes.length <= 5 : true;
        const ttsParams = await resolveTtsSynthesisParams(project, voicePreferenceOverride);

        for (let idxPos = 0; idxPos < eligibleIndices.length; idxPos += 1) {
          if (selectionSeqRef.current !== seq) break;
          const i = eligibleIndices[idxPos];
          const sc = targetScenes[i];
          const text = (sc.narrationText || sc.subtitleText).trim();

          setStatusLabel(
            `Membuat suara ${ttsParams.label} (${idxPos + 1}/${eligibleIndices.length})...`,
          );
          try {
            const res = await synthesizeVoiceAudioUnified({
              text,
              voiceURI: ttsParams.voiceURI,
              rate: ttsParams.rate,
              pitch: ttsParams.pitch,
              geminiVoice: ttsParams.geminiVoice,
              allowGemini: allowGeminiForBatch,
            });
            if (selectionSeqRef.current !== seq) break;

            const blobId = createId('tts');
            const fileName = `Suara_Otomatis_A${i + 1}.wav`;
            await saveMediaBlobToDb({
              id: blobId,
              projectId: project.id,
              kind: 'scene_audio',
              mimeType: res.mimeType,
              name: fileName,
              size: res.blob.size,
              blob: res.blob,
              createdAt: Date.now(),
            });

            const syncedDuration = Math.max(2, Number((res.durationSec + 0.35).toFixed(1)));
            onUpdateScene(
              sc.id,
              (prevSc) => ({
                ...prevSc,
                audioBlobId: blobId,
                audioName: `${ttsParams.label} (${formatBytes(res.blob.size)})`,
                audioDurationSec: res.durationSec,
                durationSec: syncedDuration,
              }),
              true,
            );
            successCount += 1;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Gagal membuat suara.';
            if (!isNative && isAllWebTtsBlocked()) {
              stoppedByError = msg;
              break;
            }
            if (!stoppedByError) {
              stoppedByError = msg;
            }
          }
        }
        await onRefreshMediaBytes(project.id);
        if (successCount > 0 && selectionSeqRef.current === seq) {
          onNotify(
            'success',
            `Suara ${ttsParams.label} terisi (${successCount} adegan)`,
            'Audio narasi otomatis terdengar di pratinjau dan ikut terekam ke file video.',
          );
        }
        if (stoppedByError && successCount === 0 && selectionSeqRef.current === seq) {
          onNotify('warning', 'Suara otomatis belum bisa dibuat', stoppedByError);
        }
      } finally {
        if (selectionSeqRef.current === seq) {
          setTtsBusy(false);
          setStatusLabel('');
        }
      }
      return successCount;
    },
    [onNotify, onRefreshMediaBytes, onUpdateScene, project],
  );

  /**
   * Called automatically when user clicks/selects a voice or clicks "Tes":
   * Synthesizes & speaks the active scene's narration text aloud with the selected voice,
   * attaches real WAV audio to the active scene, and optionally syncs remaining scenes.
   */
  const speakAndApplySelectedVoice = useCallback(
    async (options: {
      scene: SceneItem;
      sceneIndex: number;
      voicePreferenceOverride?: VoicePreference;
      syncAllScenes?: boolean;
    }): Promise<void> => {
      if (!project) return;
      const { scene, sceneIndex, voicePreferenceOverride, syncAllScenes = true } = options;
      const seq = ++selectionSeqRef.current;

      stopVoiceAudioPlayback();

      const rawNarration = (scene.narrationText || scene.subtitleText || '').trim();
      const hasRealNarration = rawNarration.length > 0;
      const speechText =
        rawNarration ||
        'Halo, ini adalah suara pilihan Anda untuk membacakan teks narasi di KisahLayar.';

      const ttsParams = await resolveTtsSynthesisParams(project, voicePreferenceOverride);
      const isNative = isAndroidNativeBridgeAvailable();
      const allowGeminiForSet = isNative
        ? project.scenes.length <= 5 || !syncAllScenes
        : true;

      setTtsBusy(true);
      setStatusLabel(`Membacakan Adegan ${sceneIndex + 1} dengan ${ttsParams.label}...`);
      try {
        const res = await synthesizeVoiceAudioUnified({
          text: speechText,
          voiceURI: ttsParams.voiceURI,
          rate: ttsParams.rate,
          pitch: ttsParams.pitch,
          geminiVoice: ttsParams.geminiVoice,
          allowGemini: allowGeminiForSet,
        });

        if (selectionSeqRef.current !== seq) return;

        // Play the selected voice reading the narration aloud immediately
        playWavBlobAloud(res.blob);

        if (hasRealNarration) {
          const blobId = createId('tts');
          const fileName = `Suara_Otomatis_A${sceneIndex + 1}.wav`;
          await saveMediaBlobToDb({
            id: blobId,
            projectId: project.id,
            kind: 'scene_audio',
            mimeType: res.mimeType,
            name: fileName,
            size: res.blob.size,
            blob: res.blob,
            createdAt: Date.now(),
          });

          if (selectionSeqRef.current !== seq) return;

          const syncedDuration = Math.max(2, Number((res.durationSec + 0.35).toFixed(1)));
          onUpdateScene(
            scene.id,
            (sc) => ({
              ...sc,
              audioBlobId: blobId,
              audioName: `${ttsParams.label} (${formatBytes(res.blob.size)})`,
              audioDurationSec: res.durationSec,
              durationSec: syncedDuration,
            }),
            true,
          );
          await onRefreshMediaBytes(project.id);
        }

        // Automatically sync remaining text-bearing scenes to this newly selected voice
        if (syncAllScenes && project.scenes.length > 1) {
          let syncedOthers = 0;
          for (let i = 0; i < project.scenes.length; i += 1) {
            if (selectionSeqRef.current !== seq) return;
            const sc = project.scenes[i];
            if (sc.id === scene.id) continue;
            // Respect user's manual microphone recording if present
            if (sc.audioName?.startsWith('Rekaman_')) continue;
            const scText = (sc.narrationText || sc.subtitleText).trim();
            if (!scText) continue;

            setStatusLabel(`Menyiapkan suara Adegan ${i + 1}/${project.scenes.length}...`);
            try {
              const scRes = await synthesizeVoiceAudioUnified({
                text: scText,
                voiceURI: ttsParams.voiceURI,
                rate: ttsParams.rate,
                pitch: ttsParams.pitch,
                geminiVoice: ttsParams.geminiVoice,
                allowGemini: allowGeminiForSet,
              });
              if (selectionSeqRef.current !== seq) return;

              const scBlobId = createId('tts');
              await saveMediaBlobToDb({
                id: scBlobId,
                projectId: project.id,
                kind: 'scene_audio',
                mimeType: scRes.mimeType,
                name: `Suara_Otomatis_A${i + 1}.wav`,
                size: scRes.blob.size,
                blob: scRes.blob,
                createdAt: Date.now(),
              });
              const scDur = Math.max(2, Number((scRes.durationSec + 0.35).toFixed(1)));
              onUpdateScene(
                sc.id,
                (prevSc) => ({
                  ...prevSc,
                  audioBlobId: scBlobId,
                  audioName: `${ttsParams.label} (${formatBytes(scRes.blob.size)})`,
                  audioDurationSec: scRes.durationSec,
                  durationSec: scDur,
                }),
                true,
              );
              syncedOthers += 1;
            } catch {
              if (!isNative && isAllWebTtsBlocked()) {
                break;
              }
            }
          }
          await onRefreshMediaBytes(project.id);
          if (syncedOthers > 0 && selectionSeqRef.current === seq) {
            onNotify(
              'success',
              `Suara ${ttsParams.label} terpasang ke ${syncedOthers + (hasRealNarration ? 1 : 0)} adegan`,
            );
          }
        }
      } catch (err) {
        if (selectionSeqRef.current === seq) {
          const message = err instanceof Error ? err.message : undefined;
          // Play live browser Web Speech fallback so user still hears preview aloud
          if (!isNative) {
            speakBrowserPreviewFallback(
              speechText,
              ttsParams,
              () => setIsSpeakingAudio(true),
              () => setIsSpeakingAudio(false),
            );
          }
          onNotify(
            'warning',
            'Pratinjau diputar, file suara belum tersimpan',
            message || 'Gunakan Rekam Sendiri / Kirim Suara jika layanan suara AI sedang tidak tersedia.',
          );
        }
      } finally {
        if (selectionSeqRef.current === seq) {
          setTtsBusy(false);
          setStatusLabel('');
        }
      }
    },
    [
      onNotify,
      onRefreshMediaBytes,
      onUpdateScene,
      playWavBlobAloud,
      project,
      stopVoiceAudioPlayback,
    ],
  );

  const generateAutoTextWithGemini = useCallback(
    async (options?: {
      promptOverride?: string;
      styleOverride?: string;
      sceneCountOverride?: number;
      targetProject?: StudioProject;
      autoSpeakAfter?: boolean;
    }): Promise<SceneItem[] | null> => {
      const target = options?.targetProject ?? project;
      if (!target || target.scenes.length === 0) return null;

      const desiredCount = clampSceneCount(
        options?.sceneCountOverride ?? target.scenes.length,
      );

      const usingGeminiBridge = isGeminiAiBridgeAvailable();
      const workingBaseScenes = resizeScenesToCount(
        target.scenes,
        target.cutPanels ?? [],
        desiredCount,
      );

      setAiBusy(true);
      setStatusLabel(
        usingGeminiBridge
          ? `Memotong & membuat naskah otomatis (${desiredCount} adegan) dengan Gemini...`
          : `Memotong & menyusun naskah otomatis (${desiredCount} adegan) di browser laptop...`,
      );

      try {
        const total = workingBaseScenes.length;
        const step = Math.max(1, Math.floor(total / 6));
        const sampledImages: Array<{ sceneNumber: number; base64: string }> = [];

        for (let i = 0; i < total && sampledImages.length < 6; i += step) {
          const sc = workingBaseScenes[i];
          if (sc.imageBlobId) {
            const media = await getMediaBlobFromDb(sc.imageBlobId);
            if (media) {
              const b64 = await resizeImageBlobToJpegBase64(media.blob, 448);
              if (b64) {
                sampledImages.push({ sceneNumber: i + 1, base64: b64 });
              }
            }
          }
        }

        const promptText =
          (options?.promptOverride ?? target.aiPrompt ?? target.rawStory ?? '').trim() ||
          target.name;
        const styleText = (options?.styleOverride ?? target.aiStylePreset ?? 'Otomatis').trim();

        const generated = await generateGeminiAutoNarration({
          prompt: promptText,
          style: styleText,
          sceneCount: total,
          existingNarrations: workingBaseScenes.map((s) => s.narrationText),
          sceneImages: sampledImages,
        });

        const updatedScenes: SceneItem[] = workingBaseScenes.map((sc, idx) => {
          const matched =
            generated.scenes.find((item) => item.sceneNumber === idx + 1) ?? generated.scenes[idx];
          if (!matched) return sc;
          const narration = matched.narrationText?.trim() || sc.narrationText;
          const subtitle = matched.subtitleText?.trim() || narration || sc.subtitleText;
          const textChanged = narration !== sc.narrationText;
          const keepManualRecording = Boolean(sc.audioName?.startsWith('Rekaman_'));
          return {
            ...sc,
            narrationText: narration,
            subtitleText: subtitle,
            ...(textChanged && !keepManualRecording
              ? {
                  audioBlobId: null,
                  audioName: null,
                  audioDurationSec: null,
                }
              : {}),
          };
        });

        onUpdateProject(
          (prev) => ({
            ...prev,
            aiPrompt: promptText,
            aiStylePreset: styleText,
            rawStory: updatedScenes.map((s) => s.narrationText).filter(Boolean).join('\n\n'),
            backgroundMusicMood:
              prev.backgroundMusicMood && prev.backgroundMusicMood !== 'none'
                ? prev.backgroundMusicMood
                : (generated.recommendedMood ?? 'sedih'),
            scenes: updatedScenes,
          }),
          true,
        );

        onNotify(
          'success',
          'Teks narasi & subtitle otomatis selesai dibuat!',
          usingGeminiBridge
            ? `Prompt dipotong menjadi ${updatedScenes.length} adegan oleh Gemini AI.`
            : `Cerita dipotong rapi menjadi ${updatedScenes.length} adegan secara otomatis di browser laptop.`,
        );

        setAiBusy(false);

        if (options?.autoSpeakAfter !== false) {
          await synthesizeVoiceWavForAllScenes(updatedScenes);
        }

        return updatedScenes;
      } catch (err) {
        onNotify(
          'error',
          'Gagal membuat teks otomatis dengan Gemini AI',
          err instanceof Error ? err.message : 'Periksa koneksi internet dan konfigurasi Firebase.',
        );
        return null;
      } finally {
        setAiBusy(false);
        setStatusLabel('');
      }
    },
    [onNotify, onUpdateProject, project, synthesizeVoiceWavForAllScenes],
  );

  const generateAllTextsAndVoices = useCallback(async () => {
    if (!project) return;
    let workingScenes = project.scenes;
    const needsText = workingScenes.some((s) => !s.narrationText.trim());

    if (needsText || project.aiPrompt?.trim()) {
      const updated = await generateAutoTextWithGemini({
        targetProject: project,
        autoSpeakAfter: false,
      });
      if (updated) {
        workingScenes = updated;
      }
    }

    await synthesizeVoiceWavForAllScenes(workingScenes);
  }, [generateAutoTextWithGemini, project, synthesizeVoiceWavForAllScenes]);

  const fitAllSceneDurationsToNarration = useCallback(() => {
    if (!project) return;
    const result = applySmartDurationsToScenes(project.scenes, project.voicePreference.rate);
    onUpdateProject(
      (prev) => ({
        ...prev,
        scenes: result.scenes,
      }),
      true,
    );
    onNotify(
      'success',
      `Durasi disesuaikan otomatis (${result.totalDurationSec.toFixed(1)} dtk total)`,
      `${result.adjustedCount} adegan diperbarui agar gambar tampil sampai narasi selesai dibacakan.`,
    );
  }, [onNotify, onUpdateProject, project]);

  const smartMatchProjectImagesAndDurations = useCallback(async () => {
    if (!project || project.scenes.length === 0) return;
    setAiBusy(true);
    setStatusLabel('Menyiapkan pencocokan pintar gambar & narasi...');
    try {
      const result = await smartMatchImagesAndDurations(project, (lbl) => setStatusLabel(lbl));
      onUpdateProject(
        (prev) => ({
          ...prev,
          scenes: result.scenes,
        }),
        true,
      );
      if (result.visionUsed) {
        onNotify(
          'success',
          'Gambar & durasi berhasil dipaskan otomatis!',
          `${result.matchedCount} gambar diposisikan ulang • ${result.durationAdjustedCount} durasi adegan disesuaikan (${result.totalDurationSec.toFixed(1)} dtk total).`,
        );
      } else {
        onNotify(
          'info',
          `Durasi disesuaikan otomatis (${result.totalDurationSec.toFixed(1)} dtk total)`,
          result.warning || 'Semua durasi adegan kini mengikuti panjang narasi.',
        );
      }
    } catch (err) {
      onNotify(
        'error',
        'Gagal mencocokkan gambar & durasi',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setAiBusy(false);
      setStatusLabel('');
    }
  }, [onNotify, onUpdateProject, project]);

  return {
    aiBusy,
    ttsBusy,
    isSpeakingAudio,
    busy: aiBusy || ttsBusy,
    statusLabel,
    generateAutoTextWithGemini,
    synthesizeVoiceWavForScene,
    synthesizeVoiceWavForAllScenes,
    speakAndApplySelectedVoice,
    stopVoiceAudioPlayback,
    cancelTtsBatch,
    generateAllTextsAndVoices,
    fitAllSceneDurationsToNarration,
    smartMatchProjectImagesAndDurations,
  };
}
