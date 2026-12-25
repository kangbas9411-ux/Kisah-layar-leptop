import { useCallback, useState } from 'react';
import type { ToastLevel, ToastMessage } from '../types/studio';
import { createId } from '../utils/format';

export function useToast() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (level: ToastLevel, title: string, detail?: string, durationMs = 4500) => {
      const id = createId('toast');
      setToasts((prev) => [...prev.slice(-3), { id, level, title, detail }]);
      if (durationMs > 0) {
        setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, durationMs);
      }
      return id;
    },
    [],
  );

  return { toasts, showToast, dismissToast };
}
