import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastMessage } from '../types/studio';

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => {
        const iconColor =
          toast.level === 'success'
            ? '#10b981'
            : toast.level === 'error'
              ? '#ef4444'
              : toast.level === 'warning'
                ? '#f59e0b'
                : '#22d3ee';

        const Icon =
          toast.level === 'success'
            ? CheckCircle2
            : toast.level === 'error'
              ? XCircle
              : toast.level === 'warning'
                ? AlertTriangle
                : Info;

        return (
          <div key={toast.id} className="toast-item" role="status">
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', minWidth: 0, flex: 1 }}>
              <Icon size={19} color={iconColor} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{toast.title}</div>
                {toast.detail && (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                    {toast.detail}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Tutup notifikasi"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-secondary)',
                padding: 4,
              }}
            >
              <X size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
