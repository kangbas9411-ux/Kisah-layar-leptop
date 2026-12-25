import React, { useState } from 'react';
import {
  Captions,
  Clapperboard,
  Images,
  Send,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import type { SocialAccountStatus, SocialPlatformId } from '../types/studio';
import { DEFAULT_SOCIAL_STATUS } from '../services/aiStudioBridge';
import { FacebookIcon, YouTubeIcon, YouTubeShortsIcon } from './SocialIcons';

export type BottomNavSection = 'video' | 'teks' | 'galeri' | 'kirim' | 'pengaturan';

interface BottomNavProps {
  activeSection: BottomNavSection;
  activeKirimPlatform?: SocialPlatformId;
  accountStatus?: SocialAccountStatus;
  kirimMenuOpen?: boolean;
  onKirimMenuOpenChange?: (open: boolean) => void;
  onSelectSection: (section: BottomNavSection) => void;
  onSelectKirimPlatform?: (platform: SocialPlatformId) => void;
}

const BOTTOM_ITEMS: Array<{
  id: BottomNavSection;
  label: string;
  icon: LucideIcon;
}> = [
  { id: 'video', label: 'Video', icon: Clapperboard },
  { id: 'teks', label: 'Teks', icon: Captions },
  { id: 'galeri', label: 'Galeri', icon: Images },
  { id: 'kirim', label: 'Kirim', icon: Send },
  { id: 'pengaturan', label: 'Pengaturan', icon: Settings },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeSection,
  activeKirimPlatform = 'youtube',
  accountStatus = DEFAULT_SOCIAL_STATUS,
  kirimMenuOpen: controlledKirimOpen,
  onKirimMenuOpenChange,
  onSelectSection,
  onSelectKirimPlatform,
}) => {
  const [internalKirimOpen, setInternalKirimOpen] = useState(false);
  const kirimMenuOpen = controlledKirimOpen ?? internalKirimOpen;

  const setKirimMenuOpen = (next: boolean) => {
    setInternalKirimOpen(next);
    onKirimMenuOpenChange?.(next);
  };

  const handleNavClick = (section: BottomNavSection) => {
    if (section === 'kirim') {
      setKirimMenuOpen(!kirimMenuOpen);
      return;
    }
    setKirimMenuOpen(false);
    onSelectSection(section);
  };

  const handleChoosePlatform = (platform: SocialPlatformId) => {
    setKirimMenuOpen(false);
    if (onSelectKirimPlatform) {
      onSelectKirimPlatform(platform);
    } else {
      onSelectSection('kirim');
    }
  };

  return (
    <>
      {kirimMenuOpen && (
        <>
          <div
            className="kirim-menu-backdrop"
            onClick={() => setKirimMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="kirim-dock-popup" role="menu" aria-label="Pilih tujuan kirim">
            <div className="kirim-dock-grid">
              <button
                type="button"
                role="menuitem"
                className={`kirim-dock-item yt ${
                  activeSection === 'kirim' && activeKirimPlatform === 'youtube' ? 'active' : ''
                }`}
                onClick={() => handleChoosePlatform('youtube')}
                aria-label="Kirim ke YouTube"
              >
                {(accountStatus.youtube.connected || Boolean(accountStatus.youtube.savedLink)) && (
                  <span className="kirim-connected-dot" aria-label="Akun YouTube terhubung" />
                )}
                <YouTubeIcon size={28} />
                <span>YouTube</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className={`kirim-dock-item shorts ${
                  activeSection === 'kirim' && activeKirimPlatform === 'youtube_shorts'
                    ? 'active'
                    : ''
                }`}
                onClick={() => handleChoosePlatform('youtube_shorts')}
                aria-label="Kirim ke YouTube Shorts"
              >
                {(accountStatus.youtube_shorts.connected ||
                  Boolean(accountStatus.youtube_shorts.savedLink)) && (
                  <span
                    className="kirim-connected-dot"
                    aria-label="Akun YouTube Shorts terhubung"
                  />
                )}
                <YouTubeShortsIcon size={28} />
                <span>YouTube Shorts</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className={`kirim-dock-item fb ${
                  activeSection === 'kirim' && activeKirimPlatform === 'facebook' ? 'active' : ''
                }`}
                onClick={() => handleChoosePlatform('facebook')}
                aria-label="Kirim ke Facebook"
              >
                {(accountStatus.facebook.connected || Boolean(accountStatus.facebook.savedLink)) && (
                  <span className="kirim-connected-dot" aria-label="Akun Facebook terhubung" />
                )}
                <FacebookIcon size={28} />
                <span>Facebook</span>
              </button>
            </div>
          </div>
        </>
      )}

      <nav className="bottom-nav-bar" aria-label="Navigasi utama">
        <div className="bottom-nav-inner">
          {BOTTOM_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              activeSection === item.id || (item.id === 'kirim' && kirimMenuOpen);
            return (
              <button
                key={item.id}
                type="button"
                className={`bottom-nav-btn ${active ? 'active' : ''}`}
                onClick={() => handleNavClick(item.id)}
                aria-current={activeSection === item.id ? 'page' : undefined}
                aria-expanded={item.id === 'kirim' ? kirimMenuOpen : undefined}
              >
                <span className="bottom-nav-icon-pill">
                  <Icon size={18} />
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
