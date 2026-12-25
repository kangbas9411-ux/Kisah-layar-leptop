import { useCallback, useEffect, useState } from 'react';
import type { VoicePreference } from '../types/studio';
import {
  getAndroidTtsVoices,
  isAndroidNativeBridgeAvailable,
  speakAndroidTtsPreview,
  stopAndroidTtsPreview,
} from '../services/aiStudioBridge';
import {
  findIndonesianPresetById,
  resolveGeminiVoiceForSlot,
} from '../utils/indonesianVoices';

export interface DeviceVoiceItem {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

export function useDeviceVoices(preference: VoicePreference) {
  const nativeTtsAvailable = isAndroidNativeBridgeAvailable();
  const webSpeechAvailable =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const [voices, setVoices] = useState<DeviceVoiceItem[]>([]);
  const [speechSupported] = useState<boolean>(nativeTtsAvailable || webSpeechAvailable);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const refreshVoices = useCallback(() => {
    if (nativeTtsAvailable) {
      getAndroidTtsVoices()
        .then((nativeList) => {
          const mapped: DeviceVoiceItem[] = nativeList.map((v, idx) => ({
            voiceURI: v.voiceURI,
            name: v.name,
            lang: v.lang,
            localService: v.local,
            default: idx === 0,
          }));
          setVoices(mapped);
        })
        .catch(() => {
          // ignore if TTS engine not ready yet
        });
      return;
    }

    if (!webSpeechAvailable) return;
    const raw = window.speechSynthesis.getVoices();
    const indonesianOnly = raw.filter((v) => v.lang.toLowerCase().startsWith('id'));
    const mapped: DeviceVoiceItem[] = indonesianOnly.map((v) => ({
      voiceURI: v.voiceURI,
      name: v.name,
      lang: v.lang,
      localService: v.localService,
      default: v.default,
    }));
    mapped.sort((a, b) => a.name.localeCompare(b.name));
    setVoices(mapped);
  }, [nativeTtsAvailable, webSpeechAvailable]);

  useEffect(() => {
    refreshVoices();
    if (!nativeTtsAvailable && webSpeechAvailable) {
      const synth = window.speechSynthesis;
      const handler = () => refreshVoices();
      synth.addEventListener?.('voiceschanged', handler);
      return () => {
        synth.removeEventListener?.('voiceschanged', handler);
        synth.cancel();
      };
    }
    return () => {
      if (nativeTtsAvailable) {
        stopAndroidTtsPreview();
      }
    };
  }, [nativeTtsAvailable, webSpeechAvailable, refreshVoices]);

  const selectedVoiceAvailable = Boolean(
    preference.voiceURI && voices.some((v) => v.voiceURI === preference.voiceURI),
  );

  const isSavedVoiceMissing = Boolean(
    preference.voiceURI && voices.length > 0 && !selectedVoiceAvailable,
  );

  const previewVoice = useCallback(
    (
      text: string,
      preferenceOverride?: VoicePreference,
    ): { ok: boolean; error?: string } => {
      const activePref = preferenceOverride ?? preference;
      const trimmed =
        text.trim() || 'Halo, ini adalah pratinjau suara narator KisahLayar Studio.';

      if (nativeTtsAvailable) {
        const chosenUri = activePref.voiceURI ?? voices[0]?.voiceURI ?? '';
        const preset = findIndonesianPresetById(activePref.selectedPresetId);
        const geminiVoice = activePref.customVoiceId
          ? resolveGeminiVoiceForSlot(Math.round((activePref.pitch || 1) * 10))
          : preset.geminiVoice;

        const ok = speakAndroidTtsPreview(
          trimmed,
          chosenUri,
          activePref.rate,
          activePref.pitch,
          geminiVoice,
        );
        if (ok) {
          setIsSpeaking(true);
          const estMs = Math.max(2500, Math.min(20000, trimmed.length * 95));
          window.setTimeout(() => setIsSpeaking(false), estMs);
          return { ok: true };
        }
        return {
          ok: false,
          error: 'Mesin suara Android belum siap.',
        };
      }

      if (!webSpeechAvailable) {
        return {
          ok: false,
          error: 'Perangkat/browser ini tidak mendukung pratinjau suara.',
        };
      }

      const rawVoices = window.speechSynthesis.getVoices();
      const targetVoice =
        (activePref.voiceURI
          ? rawVoices.find((v) => v.voiceURI === activePref.voiceURI)
          : undefined) ??
        rawVoices.find((v) => v.lang.toLowerCase().startsWith('id')) ??
        rawVoices[0];

      if (!targetVoice) {
        return {
          ok: false,
          error: 'Belum ada suara narator yang tersedia di perangkat ini.',
        };
      }

      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(trimmed);
      utt.voice = targetVoice;
      utt.lang = targetVoice.lang;
      utt.rate = activePref.rate;
      utt.pitch = activePref.pitch;
      utt.onstart = () => setIsSpeaking(true);
      utt.onend = () => setIsSpeaking(false);
      utt.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utt);
      return { ok: true };
    },
    [nativeTtsAvailable, webSpeechAvailable, preference, voices],
  );

  const stopPreview = useCallback(() => {
    if (nativeTtsAvailable) {
      stopAndroidTtsPreview();
      setIsSpeaking(false);
      return;
    }
    if (webSpeechAvailable) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  }, [nativeTtsAvailable, webSpeechAvailable]);

  return {
    speechSupported,
    nativeTtsAvailable,
    voices,
    selectedVoiceAvailable,
    isSavedVoiceMissing,
    isSpeaking,
    refreshVoices,
    previewVoice,
    stopPreview,
  };
}
