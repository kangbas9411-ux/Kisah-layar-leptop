import { saveBlobNative } from './aiStudioBridge';

interface SaveFilePickerHandle {
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface SavePickerWindow {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<SaveFilePickerHandle>;
}

export async function triggerBlobDownload(
  blob: Blob,
  fileName: string,
  options?: { preferSavePicker?: boolean },
): Promise<{ usedAndroidBridge: boolean; usedSavePicker?: boolean; cancelled?: boolean }> {
  const savedOnAndroid = await saveBlobNative(blob, fileName);
  if (savedOnAndroid) {
    return { usedAndroidBridge: true };
  }

  // Optional File System Access API on Chromium desktop when explicitly requested
  if (options?.preferSavePicker && typeof window !== 'undefined') {
    const pickerWin = window as unknown as SavePickerWindow;
    if (typeof pickerWin.showSaveFilePicker === 'function') {
      try {
        const mime = blob.type.split(';')[0] || 'application/octet-stream';
        const extMatch = /\.([a-z0-9]+)$/i.exec(fileName);
        const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
        const handle = await pickerWin.showSaveFilePicker({
          suggestedName: fileName,
          types: ext
            ? [
                {
                  description: `File ${ext.slice(1).toUpperCase()}`,
                  accept: { [mime]: [ext] },
                },
              ]
            : undefined,
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { usedAndroidBridge: false, usedSavePicker: true };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { usedAndroidBridge: false, usedSavePicker: true, cancelled: true };
        }
        // Fallback to standard anchor download if picker is blocked or fails
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 4000);
  return { usedAndroidBridge: false, usedSavePicker: false };
}
