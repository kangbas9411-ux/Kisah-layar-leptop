import React, { useState } from 'react';
import { FolderPlus, Layers, Link2, Pencil, Trash2, Check, X } from 'lucide-react';
import type { CollageCategoryItem } from '../types/studio';

interface CollageCategoriesBarProps {
  categories: CollageCategoryItem[];
  activeCategoryId: string | 'all';
  totalPanelsCount: number;
  categoryPanelCounts: Record<string, number>;
  appendMode: boolean;
  disabled?: boolean;
  onSelectCategory: (id: string | 'all') => void;
  onToggleAppendMode: (next: boolean) => void;
  onAddCategory: (name: string) => void;
  onRenameCategory: (categoryId: string, nextName: string) => void;
  onDeleteCategory: (categoryId: string) => void;
  onPairActiveCategory: () => void;
  onPairAllPanels: () => void;
}

export function getNextCategoryName(existing: CollageCategoryItem[]): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i < letters.length; i += 1) {
    const candidate = `Kategori ${letters[i]}`;
    if (!existing.some((c) => c.name.toLowerCase() === candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `Kategori ${existing.length + 1}`;
}

export const CollageCategoriesBar: React.FC<CollageCategoriesBarProps> = ({
  categories,
  activeCategoryId,
  totalPanelsCount,
  categoryPanelCounts,
  appendMode,
  disabled = false,
  onSelectCategory,
  onToggleAppendMode,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  onPairActiveCategory,
  onPairAllPanels,
}) => {
  const [adding, setAdding] = useState(false);
  const [newNameDraft, setNewNameDraft] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const activeCategory =
    activeCategoryId !== 'all'
      ? categories.find((c) => c.id === activeCategoryId) ?? null
      : null;

  const activeCount = activeCategory ? categoryPanelCounts[activeCategory.id] ?? 0 : 0;

  const submitAdd = () => {
    const trimmed = newNameDraft.trim() || getNextCategoryName(categories);
    onAddCategory(trimmed);
    setNewNameDraft('');
    setAdding(false);
  };

  const submitRename = () => {
    if (renamingId && renameDraft.trim()) {
      onRenameCategory(renamingId, renameDraft.trim());
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <div className="scene-card-item" style={{ gap: 10, marginBottom: 14 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Layers size={16} style={{ color: '#34d399' }} />
          <strong style={{ fontSize: '0.9rem' }}>
            Kategori Kolase &amp; Galeri Banyak ({categories.length} Kategori • {totalPanelsCount} Panel)
          </strong>
        </div>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.78rem',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={appendMode}
            onChange={(e) => onToggleAppendMode(e.target.checked)}
          />
          <span>Tambahkan ke Galeri (Jangan Timpa Kategori Lain)</span>
        </label>
      </div>

      <div className="row-wrap" style={{ gap: 6 }}>
        <button
          type="button"
          className={`scene-chip ${activeCategoryId === 'all' ? 'active' : ''}`}
          style={{ minHeight: 36, padding: '4px 12px', fontSize: '0.8rem' }}
          onClick={() => onSelectCategory('all')}
        >
          Semua ({totalPanelsCount})
        </button>

        {categories.map((cat) => {
          const count = categoryPanelCounts[cat.id] ?? cat.panelCount ?? 0;
          const isActive = activeCategoryId === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              className={`scene-chip ${isActive ? 'active' : ''}`}
              style={{ minHeight: 36, padding: '4px 12px', fontSize: '0.8rem' }}
              onClick={() => {
                setConfirmDeleteId(null);
                onSelectCategory(cat.id);
              }}
            >
              {cat.name} ({count})
            </button>
          );
        })}

        {adding ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              type="text"
              className="input-control"
              style={{ width: 150, minHeight: 34, padding: '4px 8px', fontSize: '0.8rem' }}
              placeholder={getNextCategoryName(categories)}
              value={newNameDraft}
              autoFocus
              onChange={(e) => setNewNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitAdd();
                if (e.key === 'Escape') {
                  setAdding(false);
                  setNewNameDraft('');
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              style={{ minHeight: 34, padding: '0 8px' }}
              aria-label="Simpan kategori baru"
              onClick={submitAdd}
            >
              <Check size={14} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 34, padding: '0 8px' }}
              aria-label="Batal tambah kategori"
              onClick={() => {
                setAdding(false);
                setNewNameDraft('');
              }}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            style={{ minHeight: 36 }}
            disabled={disabled}
            onClick={() => {
              setNewNameDraft(getNextCategoryName(categories));
              setAdding(true);
            }}
          >
            <FolderPlus size={14} />
            <span>+ Tambah Kategori</span>
          </button>
        )}
      </div>

      {activeCategory && (
        <div
          className="row-wrap"
          style={{
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: 6,
            borderTop: '1px solid rgba(148, 163, 184, 0.14)',
            gap: 8,
          }}
        >
          {renamingId === activeCategory.id ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input
                type="text"
                className="input-control"
                style={{ width: 170, minHeight: 32, padding: '4px 8px', fontSize: '0.8rem' }}
                value={renameDraft}
                autoFocus
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitRename();
                  if (e.key === 'Escape') setRenamingId(null);
                }}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ minHeight: 32 }}
                onClick={submitRename}
              >
                Simpan
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ minHeight: 32 }}
                onClick={() => setRenamingId(null)}
              >
                Batal
              </button>
            </div>
          ) : (
            <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
              <span className="badge badge-cyan">{activeCategory.name}</span>
              {activeCategory.collageFileName && (
                <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                  {activeCategory.collageFileName}
                  {activeCategory.collageWidth && activeCategory.collageHeight
                    ? ` (${activeCategory.collageWidth}×${activeCategory.collageHeight} px)`
                    : ''}
                </span>
              )}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ minHeight: 30, padding: '2px 8px' }}
                onClick={() => {
                  setRenameDraft(activeCategory.name);
                  setRenamingId(activeCategory.id);
                }}
              >
                <Pencil size={12} />
                <span>Ganti Nama</span>
              </button>

              {confirmDeleteId === activeCategory.id ? (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    style={{ minHeight: 30, padding: '2px 8px' }}
                    onClick={() => {
                      onDeleteCategory(activeCategory.id);
                      setConfirmDeleteId(null);
                    }}
                  >
                    Yakin Hapus ({activeCount})
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ minHeight: 30, padding: '2px 8px' }}
                    onClick={() => setConfirmDeleteId(null)}
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ minHeight: 30, padding: '2px 8px', color: '#fca5a5' }}
                  onClick={() => setConfirmDeleteId(activeCategory.id)}
                >
                  <Trash2 size={12} />
                  <span>Hapus Kategori</span>
                </button>
              )}
            </div>
          )}

          {activeCount > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-cyan"
              disabled={disabled}
              onClick={onPairActiveCategory}
            >
              <Link2 size={14} />
              <span>Pasangkan Kategori Ini ({activeCount})</span>
            </button>
          )}
        </div>
      )}

      {categories.length > 1 && activeCategoryId === 'all' && totalPanelsCount > 0 && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            paddingTop: 6,
            borderTop: '1px solid rgba(148, 163, 184, 0.14)',
          }}
        >
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            Tip: Anda dapat memilih <strong>banyak file kolase sekaligus</strong> (misal 5 foto untuk Kategori A–E) agar semua otomatis terpotong &amp; masuk ke galeri ini.
          </span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={disabled}
            onClick={onPairAllPanels}
          >
            <Link2 size={14} />
            <span>Pasangkan Semua ({totalPanelsCount}) ke Adegan</span>
          </button>
        </div>
      )}
    </div>
  );
};
