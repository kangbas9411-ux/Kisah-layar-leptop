import React from 'react';
import {
  BookOpenText,
  Captions,
  Download,
  Film,
  Grid2x2,
  Mic,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import type { NavTabId } from '../types/studio';

interface NavigationTabsProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  sceneCount: number;
}

const NAV_ITEMS: Array<{ id: NavTabId; label: string; icon: LucideIcon }> = [
  { id: 'cerita', label: 'Cerita', icon: BookOpenText },
  { id: 'kolase', label: 'Gambar Kolase', icon: Grid2x2 },
  { id: 'editor', label: 'Editor Adegan', icon: SlidersHorizontal },
  { id: 'narasi', label: 'Narasi Suara', icon: Mic },
  { id: 'subtitle', label: 'Subtitle', icon: Captions },
  { id: 'pratinjau', label: 'Pratinjau Video', icon: Film },
  { id: 'ekspor', label: 'Ekspor', icon: Download },
];

export const NavigationTabs: React.FC<NavigationTabsProps> = ({
  activeTab,
  onSelectTab,
  sceneCount,
}) => {
  return (
    <div className="studio-nav-wrap">
      <nav className="studio-nav" aria-label="Navigasi utama">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-tab ${isActive ? 'active' : ''}`}
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon size={17} />
              <span>{item.label}</span>
              {item.id === 'editor' && sceneCount > 0 && (
                <span className="badge" style={{ padding: '1px 7px', fontSize: '0.7rem' }}>
                  {sceneCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
