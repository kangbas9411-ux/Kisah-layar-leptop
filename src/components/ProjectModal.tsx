import React, { useRef, useState } from 'react';
import {
  Copy,
  Download,
  FolderPlus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { StudioProject } from '../types/studio';
import { triggerBlobDownload } from '../services/downloadService';

interface ProjectModalProps {
  open: boolean;
  activeProject: StudioProject;
  projectsList: StudioProject[];
  onClose: () => void;
  onCreateProject: (name: string) => Promise<void>;
  onRenameActive: (newName: string) => void;
  onSwitchProject: (id: string) => Promise<void>;
  onDuplicateProject: (id: string) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onExportBackup: (id: string) => Promise<Blob>;
  onImportBackup: (file: File) => Promise<void>;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
}

export const ProjectModal: React.FC<ProjectModalProps> = ({
  open,
  activeProject,
  projectsList,
  onClose,
  onCreateProject,
  onRenameActive,
  onSwitchProject,
  onDuplicateProject,
  onDeleteProject,
  onExportBackup,
  onImportBackup,
  onNotify,
}) => {
  const [newName, setNewName] = useState('');
  const [editingName, setEditingName] = useState(activeProject.name);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      await onCreateProject(newName.trim());
      setNewName('');
    } finally {
      setBusy(false);
    }
  };

  const handleBackupDownload = async (proj: StudioProject) => {
    setBusy(true);
    try {
      const blob = await onExportBackup(proj.id);
      const safeTitle = proj.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'Proyek';
      await triggerBlobDownload(blob, `KisahLayar_Cadangan_${safeTitle}.json`);
      onNotify('success', 'Cadangan proyek diunduh', 'Simpan file JSON ini untuk pemulihan nanti.');
    } catch (err) {
      onNotify('error', 'Gagal mengekspor cadangan', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      await onImportBackup(file);
    } catch (err) {
      onNotify('error', 'Gagal mengimpor cadangan', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Kelola Proyek">
      <div className="modal-panel">
        <div className="studio-card-header">
          <div>
            <h2 className="card-title">Kelola Proyek (IndexedDB)</h2>
            <p className="card-subtitle">
              Semua cerita, gambar kolase, potongan, audio, dan subtitle tersimpan lokal di browser.
            </p>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        <div className="page-stack">
          <div className="field-group">
            <label className="field-label" htmlFor="active-proj-name">
              Nama Proyek Aktif
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="active-proj-name"
                className="input-control"
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                placeholder="Nama proyek..."
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  if (editingName.trim()) {
                    onRenameActive(editingName.trim());
                    onNotify('success', 'Nama proyek diperbarui');
                  }
                }}
              >
                Ubah
              </button>
            </div>
          </div>

          <form onSubmit={handleCreate} className="field-group">
            <label className="field-label" htmlFor="new-proj-name">
              Buat Proyek Baru
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="new-proj-name"
                className="input-control"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Contoh: Legenda Danau Toba"
              />
              <button type="submit" className="btn btn-cyan" disabled={busy || !newName.trim()}>
                <FolderPlus size={16} />
                <span>Buat</span>
              </button>
            </div>
          </form>

          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => handleBackupDownload(activeProject)}
            >
              <Download size={15} />
              <span>Ekspor Cadangan Proyek (.json)</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => importRef.current?.click()}
            >
              <Upload size={15} />
              <span>Impor Cadangan (.json)</span>
            </button>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />
          </div>

          <div className="divider" />

          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
            Daftar Proyek Tersimpan ({projectsList.length})
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {projectsList.map((item) => {
              const isCurrent = item.id === activeProject.id;
              const isConfirming = confirmDeleteId === item.id;
              return (
                <div
                  key={item.id}
                  className={`scene-card-item ${isCurrent ? 'selected' : ''}`}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                        {item.name} {isCurrent && <span className="badge badge-amber">Aktif</span>}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                        {item.scenes.length} adegan • Rasio {item.aspectRatio} • Diperbarui{' '}
                        {new Date(item.updatedAt).toLocaleString('id-ID')}
                      </div>
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="alert-banner alert-error" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Yakin hapus proyek ini permanen?</span>
                      <div className="row-wrap">
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await onDeleteProject(item.id);
                              setConfirmDeleteId(null);
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          Ya, Hapus
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="row-wrap">
                      {!isCurrent && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busy}
                          onClick={() => onSwitchProject(item.id)}
                        >
                          Muat Proyek
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => onDuplicateProject(item.id)}
                      >
                        <Copy size={14} />
                        <span>Duplikasi</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => handleBackupDownload(item)}
                      >
                        <Download size={14} />
                        <span>Cadangkan</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(item.id)}
                      >
                        <Trash2 size={14} />
                        <span>Hapus</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
