import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { AspectRatio, SceneItem, SubtitleStyle } from '../types/studio';
import { useMediaBlobUrl } from '../hooks/useBlobUrl';
import { renderSceneFrame } from '../services/videoCanvasRenderer';
import { formatDuration } from '../utils/format';

interface SceneCanvasPreviewProps {
  scene: SceneItem;
  sceneNumber: number;
  aspectRatio: AspectRatio;
  defaultSubtitleStyle: SubtitleStyle;
  maxWidthPx?: number;
  allowTouchDragSubtitle?: boolean;
  onSubtitleDrag?: (xPercent: number, yPercent: number) => void;
  compactControls?: boolean;
}

function getPreviewCanvasSize(ratio: AspectRatio): { width: number; height: number } {
  switch (ratio) {
    case '9:16':
      return { width: 450, height: 800 };
    case '16:9':
      return { width: 800, height: 450 };
    case '1:1':
      return { width: 600, height: 600 };
  }
}

export const SceneCanvasPreview: React.FC<SceneCanvasPreviewProps> = ({
  scene,
  sceneNumber,
  aspectRatio,
  defaultSubtitleStyle,
  maxWidthPx = 360,
  allowTouchDragSubtitle = false,
  onSubtitleDrag,
  compactControls = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageState = useMediaBlobUrl(scene.imageBlobId);
  const audioState = useMediaBlobUrl(scene.audioBlobId);

  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const playStartWallRef = useRef<number>(0);
  const subtitleBoxRef = useRef<{ boxX: number; boxY: number; boxWidth: number; boxHeight: number } | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!imageState.url) {
      setLoadedImage(null);
      return;
    }
    const img = new Image();
    img.onload = () => setLoadedImage(img);
    img.onerror = () => setLoadedImage(null);
    img.src = imageState.url;
  }, [imageState.url]);

  // Reset play state when switching scenes
  useEffect(() => {
    setIsPlaying(false);
    setElapsedSec(0);
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
  }, [scene.id]);

  // Sync audio volume live
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.volume = Math.max(0, Math.min(1, scene.audioVolume));
    }
  }, [scene.audioVolume]);

  // Render canvas frame whenever state changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = getPreviewCanvasSize(aspectRatio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { subtitleRect } = renderSceneFrame(ctx, {
      scene,
      sceneNumber,
      image: loadedImage,
      defaultSubtitleStyle,
      elapsedSec,
      canvasWidth: width,
      canvasHeight: height,
    });
    subtitleBoxRef.current = subtitleRect;
  }, [aspectRatio, defaultSubtitleStyle, elapsedSec, loadedImage, scene, sceneNumber]);

  // Animation loop during playback
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (audioElRef.current && !audioElRef.current.paused) {
        audioElRef.current.pause();
      }
      return;
    }

    const total = Math.max(0.5, scene.durationSec);
    const startOffset = elapsedSec >= total ? 0 : elapsedSec;
    playStartWallRef.current = performance.now() - startOffset * 1000;

    if (audioElRef.current && audioState.url) {
      audioElRef.current.currentTime = startOffset;
      audioElRef.current.volume = Math.max(0, Math.min(1, scene.audioVolume));
      audioElRef.current.play().catch(() => undefined);
    }

    const tick = () => {
      const nowElapsed = (performance.now() - playStartWallRef.current) / 1000;
      if (nowElapsed >= total) {
        setElapsedSec(0);
        setIsPlaying(false);
        if (audioElRef.current) {
          audioElRef.current.pause();
          audioElRef.current.currentTime = 0;
        }
        return;
      }
      setElapsedSec(nowElapsed);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, scene.id, scene.durationSec, audioState.url]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!allowTouchDragSubtitle || !onSubtitleDrag || !canvasRef.current) return;
    draggingRef.current = true;
    canvasRef.current.setPointerCapture(e.pointerId);
    updateDragFromEvent(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current || !allowTouchDragSubtitle || !onSubtitleDrag) return;
    updateDragFromEvent(e);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current || !canvasRef.current) return;
    draggingRef.current = false;
    try {
      canvasRef.current.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const updateDragFromEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !onSubtitleDrag) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = Math.round(Math.max(5, Math.min(95, ((e.clientX - rect.left) / rect.width) * 100)));
    const yPct = Math.round(Math.max(6, Math.min(94, ((e.clientY - rect.top) / rect.height) * 100)));
    onSubtitleDrag(xPct, yPct);
  };

  const ratioCss =
    aspectRatio === '9:16' ? '9 / 16' : aspectRatio === '16:9' ? '16 / 9' : '1 / 1';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {audioState.url && <audio ref={audioElRef} src={audioState.url} preload="metadata" />}

      <div className="canvas-frame-box">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            width: '100%',
            maxWidth: `${maxWidthPx}px`,
            maxHeight: '460px',
            aspectRatio: ratioCss,
            objectFit: 'contain',
            borderRadius: 10,
            touchAction: allowTouchDragSubtitle ? 'none' : 'auto',
            cursor: allowTouchDragSubtitle ? 'grab' : 'default',
          }}
        />
      </div>

      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap">
          {!isPlaying ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setIsPlaying(true)}
            >
              <Play size={15} />
              <span>{compactControls ? 'PUTAR VIDEO' : 'PUTAR'}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setIsPlaying(false)}
            >
              <Pause size={15} />
              <span>JEDA</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setIsPlaying(false);
              setElapsedSec(0);
              if (audioElRef.current) {
                audioElRef.current.pause();
                audioElRef.current.currentTime = 0;
              }
            }}
            aria-label="Ulang dari awal"
          >
            <RotateCcw size={15} />
          </button>
        </div>

        <span className="badge">
          {formatDuration(elapsedSec)} / {formatDuration(scene.durationSec)}
        </span>
      </div>
    </div>
  );
};
