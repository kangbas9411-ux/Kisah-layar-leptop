import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Columns2,
  Plus,
  RefreshCw,
  Rows2,
  Trash2,
} from 'lucide-react';
import type { CollageCutRect } from '../types/studio';
import { formatAspectRatioLabel } from '../utils/collageMath';

type DragEdge = 'left' | 'right' | 'top' | 'bottom' | 'move';

interface ActiveDragState {
  rectId: string;
  edge: DragEdge;
  startPointerX: number;
  startPointerY: number;
  origRect: CollageCutRect;
  linkedEdges: Array<{ rectId: string; edge: 'left' | 'right' | 'top' | 'bottom' }>;
}

interface CollageLineEditorProps {
  imageUrl: string | null;
  imageWidth: number;
  imageHeight: number;
  rects: CollageCutRect[];
  selectedRectId: string | null;
  syncAdjacentLines: boolean;
  processing?: boolean;
  categoryLabel?: string | null;
  onSelectRect: (rectId: string | null) => void;
  onToggleSyncAdjacent: (next: boolean) => void;
  onChangeRects: (nextRects: CollageCutRect[], immediate?: boolean) => void;
  onSplitRect: (rectId: string, direction: 'vertical' | 'horizontal') => void;
  onDeleteRect: (rectId: string) => void;
  onAddRect: () => void;
  onRecrop: () => void;
}

export const CollageLineEditor: React.FC<CollageLineEditorProps> = ({
  imageUrl,
  imageWidth,
  imageHeight,
  rects,
  selectedRectId,
  syncAdjacentLines,
  processing = false,
  categoryLabel,
  onSelectRect,
  onToggleSyncAdjacent,
  onChangeRects,
  onSplitRect,
  onDeleteRect,
  onAddRect,
  onRecrop,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragStateRef = useRef<ActiveDragState | null>(null);
  const [nudgeStep, setNudgeStep] = useState<1 | 5>(1);

  const selectedRect =
    rects.length > 0 ? rects.find((r) => r.id === selectedRectId) ?? rects[0] : null;

  // Render collage & exact pixel cut overlay without CSS distortion
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageUrl || !imageWidth || !imageHeight) return;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const maxPreview = 1100;
      const scale = Math.min(1, maxPreview / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      if (rects.length > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(5, 8, 12, 0.42)';
        ctx.fillRect(0, 0, w, h);
        for (const rect of rects) {
          ctx.drawImage(
            img,
            rect.x,
            rect.y,
            rect.width,
            rect.height,
            rect.x * scale,
            rect.y * scale,
            rect.width * scale,
            rect.height * scale,
          );
        }
        ctx.restore();
      }

      ctx.save();
      for (let idx = 0; idx < rects.length; idx += 1) {
        const rect = rects[idx];
        const rx = rect.x * scale;
        const ry = rect.y * scale;
        const rw = rect.width * scale;
        const rh = rect.height * scale;
        const isSelected = selectedRect?.id === rect.id;

        ctx.strokeStyle = isSelected ? '#f59e0b' : '#22d3ee';
        ctx.lineWidth = isSelected ? 3 : 2;
        ctx.setLineDash(isSelected ? [] : [6, 4]);
        ctx.strokeRect(rx, ry, rw, rh);

        if (isSelected) {
          ctx.setLineDash([]);
          ctx.fillStyle = '#f59e0b';
          const handleLen = Math.min(26, Math.max(10, Math.min(rw, rh) * 0.4));
          const handleThick = 6;
          ctx.fillRect(rx + rw / 2 - handleLen / 2, ry - handleThick / 2, handleLen, handleThick);
          ctx.fillRect(rx + rw / 2 - handleLen / 2, ry + rh - handleThick / 2, handleLen, handleThick);
          ctx.fillRect(rx - handleThick / 2, ry + rh / 2 - handleLen / 2, handleThick, handleLen);
          ctx.fillRect(rx + rw - handleThick / 2, ry + rh / 2 - handleLen / 2, handleThick, handleLen);
        }

        ctx.setLineDash([]);
        const badgeW = 34;
        const badgeH = 22;
        ctx.fillStyle = isSelected ? '#f59e0b' : 'rgba(9, 13, 18, 0.88)';
        ctx.fillRect(rx + 4, ry + 4, badgeW, badgeH);
        ctx.fillStyle = isSelected ? '#090c12' : '#22d3ee';
        ctx.font = '700 12px Plus Jakarta Sans, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`#${idx + 1}`, rx + 4 + badgeW / 2, ry + 4 + badgeH / 2);
      }
      ctx.restore();
    };
    img.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [imageHeight, imageUrl, imageWidth, rects, selectedRect?.id]);

  const toImageCoords = (e: React.PointerEvent<HTMLCanvasElement>): { ix: number; iy: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas || !imageWidth || !imageHeight) return null;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      ix: ((e.clientX - bounds.left) / bounds.width) * imageWidth,
      iy: ((e.clientY - bounds.top) / bounds.height) * imageHeight,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (rects.length === 0 || !imageWidth || !imageHeight) return;
    const coords = toImageCoords(e);
    const canvas = canvasRef.current;
    if (!coords || !canvas) return;

    const bounds = canvas.getBoundingClientRect();
    const pxPerImageX = bounds.width / imageWidth;
    const hitTol = 18 / Math.max(0.1, pxPerImageX);

    const orderedCandidates = selectedRect
      ? [selectedRect, ...rects.filter((r) => r.id !== selectedRect.id)]
      : rects;

    let hitRect: CollageCutRect | null = null;
    let hitEdge: DragEdge | null = null;

    for (const r of orderedCandidates) {
      const withinY = coords.iy >= r.y - hitTol && coords.iy <= r.y + r.height + hitTol;
      const withinX = coords.ix >= r.x - hitTol && coords.ix <= r.x + r.width + hitTol;
      if (!withinX || !withinY) continue;

      const dLeft = Math.abs(coords.ix - r.x);
      const dRight = Math.abs(coords.ix - (r.x + r.width));
      const dTop = Math.abs(coords.iy - r.y);
      const dBottom = Math.abs(coords.iy - (r.y + r.height));
      const minEdge = Math.min(dLeft, dRight, dTop, dBottom);

      if (minEdge <= hitTol) {
        hitRect = r;
        if (minEdge === dLeft) hitEdge = 'left';
        else if (minEdge === dRight) hitEdge = 'right';
        else if (minEdge === dTop) hitEdge = 'top';
        else hitEdge = 'bottom';
        break;
      }

      if (
        coords.ix >= r.x &&
        coords.ix <= r.x + r.width &&
        coords.iy >= r.y &&
        coords.iy <= r.y + r.height
      ) {
        hitRect = r;
        hitEdge = 'move';
        break;
      }
    }

    if (!hitRect || !hitEdge) return;

    onSelectRect(hitRect.id);

    const linkedEdges: ActiveDragState['linkedEdges'] = [];
    if (syncAdjacentLines && hitEdge !== 'move') {
      const lineCoord =
        hitEdge === 'left'
          ? hitRect.x
          : hitEdge === 'right'
            ? hitRect.x + hitRect.width
            : hitEdge === 'top'
              ? hitRect.y
              : hitRect.y + hitRect.height;
      const snapTol = Math.max(10, Math.round(Math.max(imageWidth, imageHeight) * 0.025));

      for (const other of rects) {
        if (other.id === hitRect.id) continue;
        if (hitEdge === 'left' || hitEdge === 'right') {
          if (Math.abs(other.x - lineCoord) <= snapTol) {
            linkedEdges.push({ rectId: other.id, edge: 'left' });
          } else if (Math.abs(other.x + other.width - lineCoord) <= snapTol) {
            linkedEdges.push({ rectId: other.id, edge: 'right' });
          }
        } else {
          if (Math.abs(other.y - lineCoord) <= snapTol) {
            linkedEdges.push({ rectId: other.id, edge: 'top' });
          } else if (Math.abs(other.y + other.height - lineCoord) <= snapTol) {
            linkedEdges.push({ rectId: other.id, edge: 'bottom' });
          }
        }
      }
    }

    dragStateRef.current = {
      rectId: hitRect.id,
      edge: hitEdge,
      startPointerX: coords.ix,
      startPointerY: coords.iy,
      origRect: { ...hitRect },
      linkedEdges,
    };
    canvas.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || !imageWidth || !imageHeight) return;
    const coords = toImageCoords(e);
    if (!coords) return;

    const minSize = 20;
    const dx = Math.round(coords.ix - drag.startPointerX);
    const dy = Math.round(coords.iy - drag.startPointerY);

    const updated = rects.map((r) => {
      if (r.id === drag.rectId) {
        const o = drag.origRect;
        if (drag.edge === 'move') {
          return {
            ...r,
            x: Math.max(0, Math.min(imageWidth - o.width, o.x + dx)),
            y: Math.max(0, Math.min(imageHeight - o.height, o.y + dy)),
          };
        }
        if (drag.edge === 'left') {
          const nx = Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx));
          return { ...r, x: nx, width: o.x + o.width - nx };
        }
        if (drag.edge === 'right') {
          const nRight = Math.max(o.x + minSize, Math.min(imageWidth, o.x + o.width + dx));
          return { ...r, width: nRight - o.x };
        }
        if (drag.edge === 'top') {
          const ny = Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy));
          return { ...r, y: ny, height: o.y + o.height - ny };
        }
        if (drag.edge === 'bottom') {
          const nBottom = Math.max(o.y + minSize, Math.min(imageHeight, o.y + o.height + dy));
          return { ...r, height: nBottom - o.y };
        }
      }

      const linked = drag.linkedEdges.find((l) => l.rectId === r.id);
      if (linked) {
        const o = drag.origRect;
        const targetX =
          drag.edge === 'left'
            ? Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx))
            : Math.max(o.x + minSize, Math.min(imageWidth, o.x + o.width + dx));
        const targetY =
          drag.edge === 'top'
            ? Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy))
            : Math.max(o.y + minSize, Math.min(imageHeight, o.y + o.height + dy));

        if (linked.edge === 'left' && targetX < r.x + r.width - minSize) {
          return { ...r, x: targetX, width: r.x + r.width - targetX };
        }
        if (linked.edge === 'right' && targetX > r.x + minSize) {
          return { ...r, width: targetX - r.x };
        }
        if (linked.edge === 'top' && targetY < r.y + r.height - minSize) {
          return { ...r, y: targetY, height: r.y + r.height - targetY };
        }
        if (linked.edge === 'bottom' && targetY > r.y + minSize) {
          return { ...r, height: targetY - r.y };
        }
      }
      return r;
    });

    onChangeRects(updated, false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const applyNudge = (field: 'x' | 'y' | 'width' | 'height', delta: number) => {
    if (!selectedRect) return;
    const minSize = 16;
    const updated = rects.map((r) => {
      if (r.id !== selectedRect.id) return r;
      if (field === 'x') {
        const nx = Math.max(0, Math.min(imageWidth - r.width, r.x + delta));
        return { ...r, x: nx };
      }
      if (field === 'y') {
        const ny = Math.max(0, Math.min(imageHeight - r.height, r.y + delta));
        return { ...r, y: ny };
      }
      if (field === 'width') {
        const nw = Math.max(minSize, Math.min(imageWidth - r.x, r.width + delta));
        return { ...r, width: nw };
      }
      const nh = Math.max(minSize, Math.min(imageHeight - r.y, r.height + delta));
      return { ...r, height: nh };
    });
    onChangeRects(updated, true);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.8rem',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={syncAdjacentLines}
            onChange={(e) => onToggleSyncAdjacent(e.target.checked)}
          />
          <span>Gerakkan garis bersama</span>
        </label>

        {categoryLabel && <span className="badge badge-cyan">{categoryLabel}</span>}
      </div>

      {/* Exact-coordinate canvas wrapper: width 100%, height auto, zero objectFit distortion */}
      <div
        style={{
          width: '100%',
          maxHeight: 520,
          overflow: 'auto',
          background: '#05080b',
          border: '1px solid var(--border-subtle)',
          borderRadius: 12,
          padding: 6,
        }}
      >
        {imageUrl ? (
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              width: '100%',
              height: 'auto',
              display: 'block',
              touchAction: 'none',
              cursor: 'crosshair',
              borderRadius: 6,
            }}
          />
        ) : (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            Memuat gambar kolase...
          </div>
        )}
      </div>

      {selectedRect && (
        <div className="scene-card-item" style={{ gap: 8 }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#fbbf24' }}>
              Kotak #{rects.findIndex((r) => r.id === selectedRect.id) + 1}:{' '}
              <span style={{ color: 'var(--text-primary)' }}>
                {selectedRect.width}×{selectedRect.height} px
              </span>{' '}
              <span className="badge" style={{ marginLeft: 4 }}>
                {formatAspectRatioLabel(selectedRect.width, selectedRect.height)}
              </span>
              <span style={{ color: 'var(--text-secondary)', fontWeight: 500, marginLeft: 6 }}>
                (x:{selectedRect.x}, y:{selectedRect.y})
              </span>
            </div>

            <div className="row-wrap" style={{ gap: 4 }}>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Langkah:</span>
              <button
                type="button"
                className={`scene-chip ${nudgeStep === 1 ? 'active' : ''}`}
                style={{ minHeight: 28, padding: '2px 8px', fontSize: '0.72rem' }}
                onClick={() => setNudgeStep(1)}
              >
                1 px
              </button>
              <button
                type="button"
                className={`scene-chip ${nudgeStep === 5 ? 'active' : ''}`}
                style={{ minHeight: 28, padding: '2px 8px', fontSize: '0.72rem' }}
                onClick={() => setNudgeStep(5)}
              >
                5 px
              </button>
            </div>
          </div>

          <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', minWidth: 46 }}>Geser:</span>
            <button type="button" className="btn btn-sm" aria-label="Geser kotak ke kiri" onClick={() => applyNudge('x', -nudgeStep)}>
              <ArrowLeft size={13} />
            </button>
            <button type="button" className="btn btn-sm" aria-label="Geser kotak ke kanan" onClick={() => applyNudge('x', nudgeStep)}>
              <ArrowRight size={13} />
            </button>
            <button type="button" className="btn btn-sm" aria-label="Geser kotak ke atas" onClick={() => applyNudge('y', -nudgeStep)}>
              <ArrowUp size={13} />
            </button>
            <button type="button" className="btn btn-sm" aria-label="Geser kotak ke bawah" onClick={() => applyNudge('y', nudgeStep)}>
              <ArrowDown size={13} />
            </button>

            <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginLeft: 6 }}>Ukuran:</span>
            <button type="button" className="btn btn-sm" onClick={() => applyNudge('width', -nudgeStep)}>
              L−
            </button>
            <button type="button" className="btn btn-sm" onClick={() => applyNudge('width', nudgeStep)}>
              L+
            </button>
            <button type="button" className="btn btn-sm" onClick={() => applyNudge('height', -nudgeStep)}>
              T−
            </button>
            <button type="button" className="btn btn-sm" onClick={() => applyNudge('height', nudgeStep)}>
              T+
            </button>
          </div>

          <div className="row-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onSplitRect(selectedRect.id, 'vertical')}
            >
              <Columns2 size={14} />
              <span>Bagi Kiri-Kanan</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onSplitRect(selectedRect.id, 'horizontal')}
            >
              <Rows2 size={14} />
              <span>Bagi Atas-Bawah</span>
            </button>
            <button type="button" className="btn btn-sm" onClick={onAddRect}>
              <Plus size={14} />
              <span>Tambah Kotak</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={rects.length <= 1}
              aria-label="Hapus kotak terpilih"
              onClick={() => onDeleteRect(selectedRect.id)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        className="btn btn-primary"
        disabled={processing || rects.length === 0}
        onClick={onRecrop}
      >
        <RefreshCw size={16} />
        <span>Terapkan Garis &amp; Potong Ulang ({rects.length} Kotak)</span>
      </button>
    </div>
  );
};
