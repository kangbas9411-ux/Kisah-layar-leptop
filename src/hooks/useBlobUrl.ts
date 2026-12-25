import { useEffect, useState } from 'react';
import { getMediaBlobFromDb } from '../services/projectDb';

export interface BlobPreviewState {
  url: string | null;
  blob: Blob | null;
  mimeType: string | null;
  size: number;
  loading: boolean;
}

/**
 * Resolves a mediaBlobId from IndexedDB into a safe Blob URL
 * and revokes the Blob URL automatically on change or unmount.
 */
export function useMediaBlobUrl(blobId: string | null | undefined): BlobPreviewState {
  const [state, setState] = useState<BlobPreviewState>({
    url: null,
    blob: null,
    mimeType: null,
    size: 0,
    loading: Boolean(blobId),
  });

  useEffect(() => {
    if (!blobId) {
      setState({
        url: null,
        blob: null,
        mimeType: null,
        size: 0,
        loading: false,
      });
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setState((prev) => ({ ...prev, loading: true }));

    getMediaBlobFromDb(blobId)
      .then((record) => {
        if (cancelled) return;
        if (!record) {
          setState({
            url: null,
            blob: null,
            mimeType: null,
            size: 0,
            loading: false,
          });
          return;
        }
        createdUrl = URL.createObjectURL(record.blob);
        setState({
          url: createdUrl,
          blob: record.blob,
          mimeType: record.mimeType,
          size: record.size,
          loading: false,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            url: null,
            blob: null,
            mimeType: null,
            size: 0,
            loading: false,
          });
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [blobId]);

  return state;
}
