import React from 'react';
import { Cloud, CloudOff, FolderOpen, LogIn, LogOut, RefreshCw, Sparkles } from 'lucide-react';
import type { AspectRatio } from '../types/studio';
import type { CloudSyncState } from '../services/cloudSyncService';

interface HeaderProps {
  projectName: string;
  sectionTitle?: string;
  aspectRatio: AspectRatio;
  sceneCount: number;
  saving: boolean;
  generating: boolean;
  onOpenProjects: () => void;
  onQuickGenerate: () => void;
  userEmail?: string | null;
  userDisplayName?: string | null;
  userPhotoUrl?: string | null;
  authBusy?: boolean;
  syncState?: CloudSyncState;
  syncStatusLabel?: string;
  onSignInGoogle?: () => void;
  onSignOutGoogle?: () => void;
  onSyncNow?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  projectName,
  sectionTitle,
  aspectRatio,
  sceneCount,
  saving,
  generating,
  onOpenProjects,
  onQuickGenerate,
  userEmail = null,
  userDisplayName = null,
  userPhotoUrl = null,
  authBusy = false,
  syncState = 'local',
  syncStatusLabel = 'Offline / Tersimpan Lokal',
  onSignInGoogle,
  onSignOutGoogle,
  onSyncNow,
}) => {
  const isSignedIn = Boolean(userEmail || userDisplayName);
  const pillClass =
    syncState === 'synced'
      ? 'cloud-sync-pill synced'
      : syncState === 'syncing'
        ? 'cloud-sync-pill syncing'
        : syncState === 'error'
          ? 'cloud-sync-pill error'
          : 'cloud-sync-pill local';

  return (
    <header className="studio-header">
      <div className="studio-header-inner">
        <div className="brand-cluster">
          <span className="header-status-dot mobile-only-dot" aria-hidden="true" />
          <button
            type="button"
            className="header-brand-btn"
            onClick={onOpenProjects}
            title="Kelola & Ganti Proyek"
          >
            <span className="brand-name mobile-brand-label">KisahLayar Studio</span>
            {sectionTitle && (
              <span className="desktop-section-title">{sectionTitle}</span>
            )}
            <span className="header-meta-text">
              • {aspectRatio} • {saving ? 'Menyimpan...' : projectName}
            </span>
            <FolderOpen size={14} style={{ opacity: 0.72, flexShrink: 0 }} />
          </button>
        </div>

        <div className="header-actions">
          {onSyncNow && (
            <button
              type="button"
              className={pillClass}
              onClick={onSyncNow}
              disabled={syncState === 'syncing' || authBusy}
              title={
                isSignedIn
                  ? `${syncStatusLabel} — Klik untuk sinkronkan sekarang`
                  : 'Masuk Google untuk sinkronisasi cloud antar perangkat'
              }
            >
              {syncState === 'syncing' ? (
                <RefreshCw size={13} className="spin-icon" />
              ) : syncState === 'synced' ? (
                <Cloud size={13} />
              ) : (
                <CloudOff size={13} />
              )}
              <span className="cloud-sync-pill-text">{syncStatusLabel}</span>
            </button>
          )}

          {!isSignedIn && onSignInGoogle && (
            <button
              type="button"
              className="btn-auth-pill"
              onClick={onSignInGoogle}
              disabled={authBusy}
              title="Masuk dengan akun Google untuk sinkronisasi HP ↔ Laptop"
            >
              <LogIn size={14} />
              <span className="btn-auth-label">{authBusy ? 'Memuat...' : 'Masuk'}</span>
            </button>
          )}

          {isSignedIn && onSignOutGoogle && (
            <div className="header-user-chip" title={userEmail || userDisplayName || 'Akun Google'}>
              {userPhotoUrl ? (
                <img
                  src={userPhotoUrl}
                  alt={userDisplayName || 'Profil'}
                  className="header-user-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="header-user-initial">
                  {(userDisplayName || userEmail || 'U').charAt(0).toUpperCase()}
                </span>
              )}
              <button
                type="button"
                className="btn-auth-icon-out"
                onClick={onSignOutGoogle}
                disabled={authBusy}
                title="Keluar dari akun Google"
                aria-label="Keluar dari akun Google"
              >
                <LogOut size={14} />
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn-generate-pill"
            onClick={onQuickGenerate}
            disabled={generating}
            aria-label="Generate Narasi dan Suara Otomatis"
          >
            <Sparkles size={15} />
            <span>{generating ? 'Memproses...' : `Generate (${sceneCount})`}</span>
          </button>
        </div>
      </div>
    </header>
  );
};
