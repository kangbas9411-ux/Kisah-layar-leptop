import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  FolderKanban,
  KeyRound,
  LogIn,
  LogOut,
  Mic,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { StudioProject, ToastLevel } from '../types/studio';
import { useDeviceVoices } from '../hooks/useDeviceVoices';
import {
  isAndroidNativeBridgeAvailable,
  isGeminiAiBridgeAvailable,
} from '../services/aiStudioBridge';
import type { CloudSyncState, CloudSyncSummary } from '../services/cloudSyncService';
import { checkVideoExportCapability } from '../services/videoExportService';
import {
  clearStoredUserGeminiApiKey,
  getStoredUserGeminiApiKey,
  setStoredUserGeminiApiKey,
} from '../services/webTtsService';

interface PengaturanPageProps {
  project: StudioProject;
  saving: boolean;
  lastSavedAt: number | null;
  onSaveNow: () => Promise<void>;
  onOpenProjectsModal: () => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onNotify: (level: ToastLevel, title: string, detail?: string) => void;
  userEmail?: string | null;
  userDisplayName?: string | null;
  userPhotoUrl?: string | null;
  authBusy?: boolean;
  syncState?: CloudSyncState;
  syncStatusLabel?: string;
  lastSyncedAt?: number | null;
  lastSyncSummary?: CloudSyncSummary | null;
  storageWarning?: string | null;
  authError?: string | null;
  onSignInGoogle?: () => void;
  onSignOutGoogle?: () => void;
  onSyncNow?: () => void;
}

export const PengaturanPage: React.FC<PengaturanPageProps> = ({
  project,
  saving,
  lastSavedAt,
  onSaveNow,
  onOpenProjectsModal,
  onUpdateProject,
  onNotify,
  userEmail = null,
  userDisplayName = null,
  userPhotoUrl = null,
  authBusy = false,
  syncState = 'local',
  syncStatusLabel = 'Offline / Tersimpan Lokal',
  lastSyncedAt = null,
  lastSyncSummary = null,
  storageWarning = null,
  authError = null,
  onSignInGoogle,
  onSignOutGoogle,
  onSyncNow,
}) => {
  const codecCap = useMemo(() => checkVideoExportCapability(), []);
  const { voices, nativeTtsAvailable, previewVoice, refreshVoices } = useDeviceVoices(
    project.voicePreference,
  );
  const geminiReady = isGeminiAiBridgeAvailable();
  const ttsFileReady = isAndroidNativeBridgeAvailable();
  const isSignedIn = Boolean(userEmail || userDisplayName);
  const [geminiKeyDraft, setGeminiKeyDraft] = useState<string>(() => getStoredUserGeminiApiKey());
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean>(() => Boolean(getStoredUserGeminiApiKey()));

  return (
    <div className="page-stack">
      <section className="studio-card page-stack">
        <div className="studio-card-header" style={{ marginBottom: 4 }}>
          <div>
            <h1 className="card-title">
              <Cloud size={19} color={syncState === 'synced' ? '#4ade80' : '#22d3ee'} />
              <span>Akun Google &amp; Sinkronisasi Cloud (HP ↔ Laptop)</span>
            </h1>
            <p className="card-subtitle">
              Masuk dengan akun Google agar proyek, naskah, subtitle, dan urutan adegan tersinkron otomatis antar perangkat.
            </p>
          </div>
          <span
            className={`badge ${
              syncState === 'synced'
                ? 'badge-success'
                : syncState === 'syncing'
                  ? 'badge-cyan'
                  : 'badge-amber'
            }`}
          >
            {syncStatusLabel}
          </span>
        </div>

        {isSignedIn ? (
          <div className="cloud-account-box">
            <div className="cloud-account-info">
              {userPhotoUrl ? (
                <img
                  src={userPhotoUrl}
                  alt={userDisplayName || 'Profil Google'}
                  className="cloud-account-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="cloud-account-initial">
                  {(userDisplayName || userEmail || 'U').charAt(0).toUpperCase()}
                </span>
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                  {userDisplayName || 'Pengguna Google'}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  {userEmail || 'Akun terhubung'}
                </div>
                {lastSyncedAt && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    Terakhir sinkron:{' '}
                    {new Date(lastSyncedAt).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    {lastSyncSummary &&
                      ` • ${lastSyncSummary.uploadedCount} unggah / ${lastSyncSummary.downloadedCount} unduh`}
                  </div>
                )}
              </div>
            </div>

            <div className="row-wrap">
              {onSyncNow && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={syncState === 'syncing' || authBusy}
                  onClick={onSyncNow}
                >
                  <RefreshCw size={15} className={syncState === 'syncing' ? 'spin-icon' : ''} />
                  <span>{syncState === 'syncing' ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}</span>
                </button>
              )}
              {onSignOutGoogle && (
                <button
                  type="button"
                  className="btn"
                  disabled={authBusy}
                  onClick={onSignOutGoogle}
                >
                  <LogOut size={15} />
                  <span>Keluar</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="cloud-account-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.84rem' }}>
              <CloudOff size={18} color="#fbbf24" style={{ flexShrink: 0 }} />
              <span>
                Saat ini bekerja dalam mode <strong>Offline / Tersimpan Lokal</strong>. Proyek lokal Anda akan otomatis diunggah tanpa terhapus saat pertama kali masuk.
              </span>
            </div>
            {onSignInGoogle && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={authBusy}
                onClick={onSignInGoogle}
              >
                <LogIn size={16} />
                <span>{authBusy ? 'Menghubungkan...' : 'Masuk dengan Google'}</span>
              </button>
            )}
          </div>
        )}

        {storageWarning && (
          <div className="alert-banner alert-warning">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{storageWarning}</span>
          </div>
        )}

        {authError && (
          <div className="alert-banner alert-warning">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{authError}</span>
          </div>
        )}

        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>
          Keamanan akun: setiap proyek terisolasi privat per akun Google. Token OAuth YouTube &amp; Facebook tidak pernah dikirim ke dokumen publik cloud.
        </p>
      </section>

      <section className="studio-card page-stack">
        <div className="studio-card-header" style={{ marginBottom: 4 }}>
          <div>
            <h2 className="card-title">
              <Settings size={19} color="#4ade80" />
              <span>Pengaturan Studio &amp; Proyek</span>
            </h2>
          </div>
          <span className="badge badge-success">
            {lastSavedAt
              ? `Disimpan ${new Date(lastSavedAt).toLocaleTimeString('id-ID', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : 'Siap'}
          </span>
        </div>

        <div className="row-wrap">
          <button type="button" className="btn btn-primary" onClick={onOpenProjectsModal}>
            <FolderKanban size={16} />
            <span>Kelola &amp; Cadangkan Proyek (.JSON)</span>
          </button>
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={() => void onSaveNow()}
          >
            <Save size={16} />
            <span>{saving ? 'Menyimpan...' : 'Simpan Proyek Sekarang'}</span>
          </button>
        </div>

        <div className="divider" />

        <div className="grid-2">
          <div className="scene-card-item">
            <span className="badge badge-success">Status Gemini AI &amp; Suara Otomatis</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
              <Sparkles size={16} color={geminiReady ? '#4ade80' : '#22d3ee'} />
              <span>
                Narasi &amp; SEO Otomatis:{' '}
                <strong>
                  {geminiReady
                    ? 'Aktif (Gemini Firebase AI Logic)'
                    : 'Aktif (Mode Laptop • Pemotongan & SEO Lokal)'}
                </strong>
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
              <Mic size={16} color="#4ade80" />
              <span>
                Suara Narator:{' '}
                <strong>
                  {ttsFileReady
                    ? `Aktif (12 pilihan Indonesia + ${(project.customVoices ?? []).length} tambahan • ${voices.length} mesin id-ID)`
                    : nativeTtsAvailable
                      ? `Aktif (Gemini TTS WAV • 12 suara id-ID + ${voices.length} browser)`
                      : `Aktif (Gemini TTS WAV • 12 suara Indonesia + ${(project.customVoices ?? []).length} tambahan)`}
                </strong>
              </span>
            </div>

            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  refreshVoices();
                  const r = previewVoice('Halo, ini tes suara otomatis KisahLayar Studio.');
                  if (!r.ok && r.error) onNotify('warning', 'Tes suara', r.error);
                }}
              >
                <Volume2 size={14} />
                <span>Tes Suara Narator</span>
              </button>
            </div>

            {!ttsFileReady && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <KeyRound size={13} color={hasGeminiKey ? '#4ade80' : '#fbbf24'} />
                  <span>
                    {hasGeminiKey
                      ? 'Kunci Gemini AI browser aktif (suara WAV 12 karakter aktif di semua domain).'
                      : 'Opsional: tempel Kunci Gemini AI gratis agar 12 suara AI bekerja langsung di domain Cloudflare tanpa blokir App Check.'}
                  </span>
                </span>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <input
                    type="password"
                    className="input-control"
                    style={{ flex: '1 1 200px', fontSize: '0.8rem', padding: '7px 10px' }}
                    placeholder="AIza... (hanya disimpan di browser laptop ini)"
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
                      onNotify('success', 'Kunci Gemini AI disimpan di browser ini');
                    }}
                  >
                    <span>Simpan</span>
                  </button>
                  {hasGeminiKey && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        clearStoredUserGeminiApiKey();
                        setGeminiKeyDraft('');
                        setHasGeminiKey(false);
                        onNotify('info', 'Kunci Gemini AI dihapus');
                      }}
                    >
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="scene-card-item">
            <span className="badge badge-cyan">Status Ekspor Video</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
              <CheckCircle2 size={16} color={codecCap.supported ? '#4ade80' : '#ef4444'} />
              <span>
                Format MediaRecorder:{' '}
                <strong>
                  {codecCap.mp4Supported
                    ? `MP4 (${codecCap.mimeType})`
                    : codecCap.webmSupported
                      ? `WebM (${codecCap.mimeType})`
                      : 'Tidak didukung'}
                </strong>
              </span>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="default-sub-toggle">
                <span>Tampilkan Subtitle Otomatis di Video</span>
              </label>
              <button
                id="default-sub-toggle"
                type="button"
                role="switch"
                aria-checked={project.autoSubtitleEnabled !== false}
                className={`switch-toggle ${project.autoSubtitleEnabled !== false ? 'on' : ''}`}
                onClick={() =>
                  onUpdateProject(
                    (prev) => ({
                      ...prev,
                      autoSubtitleEnabled: prev.autoSubtitleEnabled === false,
                    }),
                    true,
                  )
                }
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
