import React from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import type { VideoCodecCapability } from '../services/videoExportService';

interface CodecConsentModalProps {
  open: boolean;
  capability: VideoCodecCapability;
  exportTitle: string;
  onApprove: () => void;
  onCancel: () => void;
}

export const CodecConsentModal: React.FC<CodecConsentModalProps> = ({
  open,
  capability,
  exportTitle,
  onApprove,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Konfirmasi Format Ekspor">
      <div className="modal-panel">
        <div className="studio-card-header">
          <h2 className="card-title">
            <AlertTriangle size={20} color="#f59e0b" />
            <span>Konfirmasi Format Video Alternatif</span>
          </h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel} aria-label="Batal">
            <X size={18} />
          </button>
        </div>

        <div className="page-stack">
          <div className="alert-banner alert-warning">
            <div>
              <strong>MP4 tidak didukung secara langsung oleh MediaRecorder di browser ini.</strong>
              <p style={{ margin: '6px 0 0' }}>
                {capability.reason ||
                  'Browser perangkat Anda tidak menyediakan encoder video/mp4 untuk MediaRecorder API.'}
              </p>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
            Sebagai alternatif yang jujur dan kompatibel, proses <strong>{exportTitle}</strong> dapat
            menggunakan format <strong>WebM</strong> (<code>{capability.mimeType}</code>) dengan
            ekstensi file <code>.webm</code> asli.
          </p>

          <div className="row-wrap" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="button" className="btn" onClick={onCancel}>
              Batalkan Ekspor
            </button>
            <button type="button" className="btn btn-primary" onClick={onApprove}>
              <Check size={16} />
              <span>Setuju &amp; Ekspor WebM</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
