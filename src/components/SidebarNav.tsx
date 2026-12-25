import React from 'react';
import {
  Captions,
  Clapperboard,
  Cloud,
  CloudOff,
  Download,
  FolderOpen,
  Images,
  LayoutGrid,
  LogIn,
  LogOut,
  Music,
  RefreshCw,
  Settings,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { NavTabId, SocialAccountStatus, SocialPlatformId } from '../types/studio';
import { DEFAULT_SOCIAL_STATUS } from '../services/aiStudioBridge';
import type { CloudSyncState } from '../services/cloudSyncService';
import { FacebookIcon, YouTubeIcon, YouTubeShortsIcon } from './SocialIcons';

interface SidebarNavProps {
  projectName: string;
  sceneCount: number;
  aspectRatio: string;
  activeTab: NavTabId;
  activeKirimPlatform: SocialPlatformId;
  accountStatus?: SocialAccountStatus;
  saving?: boolean;
  onSelectTab: (tab: NavTabId) => void;
  onSelectKirimPlatform: (platform: SocialPlatformId) => void;
  onOpenProjects: () => void;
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

const PRODUKSI_ITEMS: Array<{ id: NavTabId; label: string; icon: LucideIcon }> = [
  { id: 'video', label: 'Studio Adegan', icon: Clapperboard },
  { id: 'teks', label: 'Cerita & Narasi', icon: Sparkles },
  { id: 'subtitle', label: 'Subtitle', icon: Captions },
  { id: 'kolase', label: 'Kolase Pintar', icon: LayoutGrid },
  { id: 'narasi', label: 'Audio & Musik', icon: Music },
];

const DISTRIBUSI_ITEMS: Array<{ id: NavTabId; label: string; icon: LucideIcon }> = [
  { id: 'galeri', label: 'Hasil Video', icon: Images },
  { id: 'ekspor', label: 'Ekspor', icon: Download },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  projectName,
  sceneCount,
  aspectRatio,
  activeTab,
  activeKirimPlatform,
  accountStatus = DEFAULT_SOCIAL_STATUS,
  saving = false,
  onSelectTab,
  onSelectKirimPlatform,
  onOpenProjects,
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
  const isTabActive = (id: NavTabId) => {
    if (id === 'teks') return activeTab === 'teks' || activeTab === 'cerita';
    if (id === 'galeri') return activeTab === 'galeri' || activeTab === 'pratinjau';
    return activeTab === id;
  };

  return (
    <aside className="desktop-sidebar" aria-label="Sidebar navigasi desktop">
      <div className="sidebar-brand">
        <span className="header-status-dot" aria-hidden="true" />
        <div className="sidebar-brand-copy">
          <div className="sidebar-brand-title">KisahLayar Studio</div>
          <div className="sidebar-brand-sub">Mode Laptop • Web Desktop</div>
        </div>
      </div>

      <button
        type="button"
        className="sidebar-project-btn"
        onClick={onOpenProjects}
        title="Kelola Proyek (Buat, Buka, Ganti Nama, Hapus)"
      >
        <div className="sidebar-project-top">
          <FolderOpen size={15} color="#4ade80" style={{ flexShrink: 0 }} />
          <span className="sidebar-project-name">{projectName}</span>
        </div>
        <div className="sidebar-project-meta">
          {sceneCount} Adegan • {aspectRatio} • {saving ? 'Menyimpan...' : 'IndexedDB'}
        </div>
      </button>

      <div className="sidebar-scroll">
        <div className="sidebar-group">
          <div className="sidebar-group-label">Produksi</div>
          {PRODUKSI_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isTabActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`sidebar-nav-btn ${active ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="sidebar-group">
          <div className="sidebar-group-label">Distribusi</div>
          {DISTRIBUSI_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isTabActive(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`sidebar-nav-btn ${active ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="sidebar-group">
          <div className="sidebar-group-label">Kirim ke Platform</div>
          <button
            type="button"
            className={`sidebar-nav-btn ${
              activeTab === 'kirim' && activeKirimPlatform === 'youtube' ? 'active yt' : ''
            }`}
            onClick={() => onSelectKirimPlatform('youtube')}
          >
            <YouTubeIcon size={17} />
            <span>YouTube</span>
            {(accountStatus.youtube.connected || Boolean(accountStatus.youtube.savedLink)) && (
              <span className="sidebar-status-dot" title="Terhubung / Link tersimpan" />
            )}
          </button>

          <button
            type="button"
            className={`sidebar-nav-btn ${
              activeTab === 'kirim' && activeKirimPlatform === 'youtube_shorts'
                ? 'active shorts'
                : ''
            }`}
            onClick={() => onSelectKirimPlatform('youtube_shorts')}
          >
            <YouTubeShortsIcon size={17} />
            <span>YouTube Shorts</span>
            {(accountStatus.youtube_shorts.connected ||
              Boolean(accountStatus.youtube_shorts.savedLink)) && (
              <span className="sidebar-status-dot" title="Terhubung / Link tersimpan" />
            )}
          </button>

          <button
            type="button"
            className={`sidebar-nav-btn ${
              activeTab === 'kirim' && activeKirimPlatform === 'facebook' ? 'active fb' : ''
            }`}
            onClick={() => onSelectKirimPlatform('facebook')}
          >
            <FacebookIcon size={17} />
            <span>Facebook</span>
            {(accountStatus.facebook.connected || Boolean(accountStatus.facebook.savedLink)) && (
              <span className="sidebar-status-dot" title="Terhubung / Link tersimpan" />
            )}
          </button>
        </div>

        <div className="sidebar-group">
          <div className="sidebar-group-label">Sistem</div>
          <button
            type="button"
            className={`sidebar-nav-btn ${activeTab === 'pengaturan' ? 'active' : ''}`}
            onClick={() => onSelectTab('pengaturan')}
            aria-current={activeTab === 'pengaturan' ? 'page' : undefined}
          >
            <Settings size={17} />
            <span>Pengaturan</span>
          </button>
        </div>
      </div>

      <div className="sidebar-cloud-card">
        {userEmail || userDisplayName ? (
          <>
            <div className="sidebar-cloud-user">
              {userPhotoUrl ? (
                <img
                  src={userPhotoUrl}
                  alt={userDisplayName || 'Profil'}
                  className="sidebar-cloud-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="sidebar-cloud-initial">
                  {(userDisplayName || userEmail || 'U').charAt(0).toUpperCase()}
                </span>
              )}
              <div className="sidebar-cloud-meta">
                <div className="sidebar-cloud-name">{userDisplayName || 'Akun Google'}</div>
                <div className="sidebar-cloud-email">{userEmail || 'Terhubung ke Cloud'}</div>
              </div>
            </div>
            <div className="sidebar-cloud-status">
              {syncState === 'syncing' ? (
                <RefreshCw size={12} className="spin-icon" color="#38bdf8" />
              ) : syncState === 'synced' ? (
                <Cloud size={12} color="#4ade80" />
              ) : (
                <CloudOff size={12} color="#fbbf24" />
              )}
              <span>{syncStatusLabel}</span>
            </div>
            <div className="sidebar-cloud-actions">
              {onSyncNow && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ flex: 1, minHeight: 32, padding: '4px 8px', fontSize: '0.7rem' }}
                  onClick={onSyncNow}
                  disabled={syncState === 'syncing' || authBusy}
                >
                  <RefreshCw size={12} />
                  <span>Sinkron</span>
                </button>
              )}
              {onSignOutGoogle && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ minHeight: 32, padding: '4px 8px', fontSize: '0.7rem' }}
                  onClick={onSignOutGoogle}
                  disabled={authBusy}
                  title="Keluar dari akun Google"
                >
                  <LogOut size={12} />
                  <span>Keluar</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="sidebar-cloud-status">
              <CloudOff size={12} color="#94a3b8" />
              <span>{syncStatusLabel}</span>
            </div>
            {onSignInGoogle && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ width: '100%', minHeight: 34, fontSize: '0.74rem' }}
                onClick={onSignInGoogle}
                disabled={authBusy}
              >
                <LogIn size={13} />
                <span>{authBusy ? 'Menghubungkan...' : 'Masuk dengan Google'}</span>
              </button>
            )}
          </>
        )}
      </div>

      <div className="sidebar-footer-hints">
        <div>
          <kbd>Spasi</kbd> Putar / Jeda
        </div>
        <div>
          <kbd>←</kbd> <kbd>→</kbd> Ganti adegan
        </div>
      </div>
    </aside>
  );
};
