import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Columns2,
  ImagePlus,
  Link2,
  Plus,
  RefreshCw,
  Rows2,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CollageCropMode,
  CollageCutRect,
  CutPanelItem,
  SceneItem,
  StudioProject,
} from '../types/studio';
import { useMediaBlobUrl } from '../hooks/useBlobUrl';
import {
  cropCollageByRects,
  detectCollagePanelsFromBlob,
  probeImageDimensions,
  validateImageFile,
} from '../services/collageService';
import { getMediaBlobFromDb, saveMediaBlobToDb } from '../services/projectDb';
import { computeCollageCropRects, computeCollageRectsByCount } from '../utils/collageMath';
import { createId, formatBytes } from '../utils/format';
import { createDefaultSceneMotionFields } from '../utils/motionMath';

interface KolasePageProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onRefreshMediaBytes: (projectId: string) => Promise<void>;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
}

type DragEdge = 'left' | 'right' | 'top' | 'bottom' | 'move';

interface ActiveDragState {
  rectId: string;
  edge: DragEdge;
  startPointerX: number;
  startPointerY: number;
  origRect: CollageCutRect;
  linkedEdges: Array<{ rectId: string; edge: 'left' | 'right' | 'top' | 'bottom' }>;
}

const PanelThumbnail: React.FC<{
  panel: CutPanelItem;
  index: number;
  total: number;
  scenes: StudioProject['scenes'];
  onMove: (from: number, to: number) => void;
  onAssignScene: (panelId: string, blobId: string, sceneId: string) => void;
  onRemovePanel: (panelId: string) => void;
  onOpenLineEditor: (index: number) => void;
}> = ({ panel, index, total, scenes, onMove, onAssignScene, onRemovePanel, onOpenLineEditor }) => {
  const blobState = useMediaBlobUrl(panel.blobId);
  const assignedIdx = scenes.findIndex((s) => s.imageBlobId === panel.blobId);

  return (
    <div className="scene-card-item">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <span className={`badge ${assignedIdx >= 0 ? 'badge-success' : 'badge-amber'}`}>
          {assignedIdx >= 0 ? `Panel ${index + 1} → A${assignedIdx + 1}` : `Panel #${index + 1}`}
        </span>
        <div className="row-wrap">
          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
            {panel.width}×{panel.height}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ minHeight: 30, padding: '2px 6px' }}
            onClick={() => onRemovePanel(panel.id)}
            aria-label={`Hapus Panel ${index + 1}`}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div
        style={{
          width: '100%',
          aspectRatio: '16 / 10',
          background: '#080b10',
          borderRadius: 10,
          overflow: 'hidden',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {blobState.url ? (
          <img
            src={blobState.url}
            alt={`Potongan Panel ${index + 1}`}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Memuat gambar...</span>
        )}
      </div>

      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-sm"
            disabled={index === 0}
            onClick={() => onMove(index, index - 1)}
            aria-label={`Geser panel ${index + 1} ke kiri`}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={index === total - 1}
            onClick={() => onMove(index, index + 1)}
            aria-label={`Geser panel ${index + 1} ke kanan`}
          >
            <ArrowRight size={14} />
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => onOpenLineEditor(index)}
        >
          <Scissors size={13} />
          <span>Potong</span>
        </button>
      </div>

      <div className="field-group">
        <select
          className="select-control"
          aria-label={`Pasangkan Panel ${index + 1} ke Adegan`}
          value={assignedIdx >= 0 ? scenes[assignedIdx].id : ''}
          onChange={(e) => {
            if (e.target.value) {
              onAssignScene(panel.id, panel.blobId, e.target.value);
            }
          }}
        >
          <option value="">-- Pasangkan ke Adegan --</option>
          {scenes.map((sc, sIdx) => (
            <option key={sc.id} value={sc.id}>
              Adegan {sIdx + 1}: {sc.narrationText.slice(0, 26) || '(Tanpa teks)'}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

export const KolasePage: React.FC<KolasePageProps> = ({
  project,
  onUpdateProject,
  onRefreshMediaBytes,
  onNotify,
}) => {
  const collageBlobState = useMediaBlobUrl(project.collageBlobId);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const uploadCollageRef = useRef<HTMLInputElement>(null);
  const manualSceneUploadRef = useRef<HTMLInputElement>(null);

  const [manualTargetSceneId, setManualTargetSceneId] = useState<string>('');
  const [processingAuto, setProcessingAuto] = useState(false);
  const [selectedRectId, setSelectedRectId] = useState<string | null>(null);
  const [syncAdjacentLines, setSyncAdjacentLines] = useState(true);
  const [showLineAdjuster, setShowLineAdjuster] = useState(false);
  const [detectionSummary, setDetectionSummary] = useState<string | null>(null);

  const dragStateRef = useRef<ActiveDragState | null>(null);
  const cropMode: CollageCropMode = project.collageCropMode ?? 'auto';
  const sensitivity = project.collageSensitivity ?? 60;
  const savedTargetCount =
    project.collageTargetCount ??
    Math.max(1, project.collageGrid.rows * project.collageGrid.cols);

  const [manualCountDraft, setManualCountDraft] = useState<string>(String(savedTargetCount));
  useEffect(() => {
    setManualCountDraft(String(savedTargetCount));
  }, [savedTargetCount]);

  const parsedManualCount = useMemo(() => {
    const n = Math.round(Number(manualCountDraft));
    if (!Number.isFinite(n) || n < 1) return savedTargetCount;
    return Math.min(100, n);
  }, [manualCountDraft, savedTargetCount]);

  const manualLayout = useMemo(() => {
    const previewW = project.collageWidth || 1080;
    const previewH = project.collageHeight || 1080;
    return computeCollageRectsByCount(previewW, previewH, parsedManualCount, {
      outerMarginPx: project.collageGrid.outerMarginPx,
      gapPx: project.collageGrid.gapPx,
    });
  }, [
    project.collageWidth,
    project.collageHeight,
    project.collageGrid.outerMarginPx,
    project.collageGrid.gapPx,
    parsedManualCount,
  ]);

  const gridRects = useMemo<CollageCutRect[]>(() => {
    if (!project.collageWidth || !project.collageHeight) return [];
    const rawRects = project.collageTargetCount
      ? computeCollageRectsByCount(
          project.collageWidth,
          project.collageHeight,
          parsedManualCount,
          {
            outerMarginPx: project.collageGrid.outerMarginPx,
            gapPx: project.collageGrid.gapPx,
          },
        ).rects
      : computeCollageCropRects(
          project.collageWidth,
          project.collageHeight,
          project.collageGrid,
        );
    return rawRects.map((r) => ({
      id: `grid_${r.row}_${r.col}_${r.index}`,
      ...r,
    }));
  }, [
    project.collageWidth,
    project.collageHeight,
    project.collageGrid,
    project.collageTargetCount,
    parsedManualCount,
  ]);

  const activeRects = useMemo<CollageCutRect[]>(() => {
    if (cropMode === 'auto') {
      const saved = project.collageCutRects ?? [];
      if (saved.length > 0) return saved;
      return gridRects;
    }
    return gridRects;
  }, [cropMode, project.collageCutRects, gridRects]);

  const selectedRect = useMemo(() => {
    if (activeRects.length === 0) return null;
    return activeRects.find((r) => r.id === selectedRectId) ?? activeRects[0];
  }, [activeRects, selectedRectId]);

  /**
   * Pairs freshly cropped panels to project scenes automatically:
   * - If scenes are still blank/single placeholder, expands scenes to match all panels.
   * - Otherwise preserves existing story scenes and pairs Panel 1..N sequentially.
   */
  const buildPairedState = (
    prev: StudioProject,
    panels: CutPanelItem[],
    matchExactPanelCount: boolean,
  ): { scenes: SceneItem[]; cutPanels: CutPanelItem[] } => {
    const hasOnlyEmptyPlaceholder =
      prev.scenes.length === 1 && !prev.scenes[0].narrationText.trim() && !prev.scenes[0].subtitleText.trim();

    let baseScenes = [...prev.scenes];
    if ((matchExactPanelCount || hasOnlyEmptyPlaceholder) && panels.length > baseScenes.length) {
      const templateScene = baseScenes[0];
      const needed = panels.length - baseScenes.length;
      for (let k = 0; k < needed; k += 1) {
        const order = baseScenes.length;
        baseScenes.push({
          id: createId('scene'),
          order,
          narrationText: '',
          subtitleText: '',
          imageBlobId: null,
          imageName: null,
          imageScale: templateScene?.imageScale ?? 1,
          imageOffsetX: templateScene?.imageOffsetX ?? 0,
          imageOffsetY: templateScene?.imageOffsetY ?? 0,
          imageFit: templateScene?.imageFit ?? 'cover',
          ...createDefaultSceneMotionFields(order + 1),
          audioBlobId: null,
          audioName: null,
          audioDurationSec: null,
          audioVolume: templateScene?.audioVolume ?? 1,
          durationSec: 4,
          transition: templateScene?.transition ?? 'fade',
          transitionDurationSec: templateScene?.transitionDurationSec ?? 0.6,
          subtitleStyleOverride: templateScene?.subtitleStyleOverride,
        });
      }
    } else if (matchExactPanelCount && panels.length > 0 && panels.length < baseScenes.length) {
      baseScenes = baseScenes.slice(0, panels.length);
    }

    const nextScenes = baseScenes.map((sc, idx) => {
      const panel = panels[idx];
      if (!panel) return { ...sc, order: idx };
      return {
        ...sc,
        order: idx,
        imageBlobId: panel.blobId,
        imageName: `Panel #${idx + 1}`,
        motionType: sc.motionType || 'auto',
      };
    });

    const nextPanels = panels.map((p, idx) => ({
      ...p,
      order: idx,
      assignedSceneId: nextScenes[idx]?.id ?? null,
    }));

    return { scenes: nextScenes, cutPanels: nextPanels };
  };

  /**
   * One-step automatic detection + immediate Canvas cropping + automatic scene pairing.
   */
  const runFullAutoDetectAndCrop = useCallback(
    async (targetBlob?: Blob, customSens?: number) => {
      const targetSens = customSens ?? sensitivity;
      setProcessingAuto(true);
      try {
        let blobToAnalyze = targetBlob;
        if (!blobToAnalyze) {
          if (!project.collageBlobId) {
            onNotify('warning', 'Pilih gambar kolase terlebih dahulu');
            return;
          }
          const rec = await getMediaBlobFromDb(project.collageBlobId);
          if (!rec) throw new Error('File kolase tidak ditemukan di penyimpanan.');
          blobToAnalyze = rec.blob;
        }

        const detected = await detectCollagePanelsFromBlob(blobToAnalyze, targetSens);
        setDetectionSummary(detected.summary);

        const { panels, blobs } = await cropCollageByRects(
          project.id,
          blobToAnalyze,
          detected.rects,
        );
        for (const b of blobs) {
          await saveMediaBlobToDb(b);
        }

        onUpdateProject(
          (prev) => {
            const paired = buildPairedState(prev, panels, panels.length > 1);
            return {
              ...prev,
              collageCropMode: 'auto',
              collageSensitivity: targetSens,
              collageCutRects: detected.rects,
              cutPanels: paired.cutPanels,
              scenes: paired.scenes,
            };
          },
          true,
        );
        setSelectedRectId(detected.rects[0]?.id ?? null);
        await onRefreshMediaBytes(project.id);

        onNotify(
          panels.length > 1 ? 'success' : 'info',
          panels.length > 1
            ? `Otomatis terpotong menjadi ${panels.length} panel!`
            : 'Terdeteksi 1 panel penuh',
          panels.length > 1
            ? 'Semua panel langsung dipasangkan ke adegan dan siap bergerak menjadi video.'
            : 'Jika kolase memiliki beberapa gambar tanpa jarak, buka Sesuaikan Garis atau naikkan sensitivitas.',
        );
      } catch (err) {
        onNotify(
          'error',
          'Gagal memproses kolase otomatis',
          err instanceof Error ? err.message : undefined,
        );
      } finally {
        setProcessingAuto(false);
      }
    },
    [onNotify, onRefreshMediaBytes, onUpdateProject, project.collageBlobId, project.id, sensitivity],
  );

  /**
   * Manual exact-count crop: slices the collage into exactly `count` balanced pieces
   * (e.g. 30 panels) and pairs them automatically to project scenes.
   */
  const runManualCountCrop = useCallback(
    async (countInput?: number, targetBlob?: Blob, dimsOverride?: { width: number; height: number }) => {
      const rawCount = countInput ?? parsedManualCount;
      const finalCount = Math.max(1, Math.min(100, Math.round(rawCount) || 1));
      setManualCountDraft(String(finalCount));
      setProcessingAuto(true);
      try {
        let blobToCrop = targetBlob;
        if (!blobToCrop) {
          if (!project.collageBlobId) {
            onNotify('warning', 'Pilih gambar kolase terlebih dahulu');
            return;
          }
          const rec = await getMediaBlobFromDb(project.collageBlobId);
          if (!rec) throw new Error('File kolase tidak ditemukan di penyimpanan.');
          blobToCrop = rec.blob;
        }

        const w = dimsOverride?.width || project.collageWidth || (await probeImageDimensions(blobToCrop)).width;
        const h = dimsOverride?.height || project.collageHeight || (await probeImageDimensions(blobToCrop)).height;

        const layout = computeCollageRectsByCount(w, h, finalCount, {
          outerMarginPx: project.collageGrid.outerMarginPx,
          gapPx: project.collageGrid.gapPx,
        });
        const cutRects: CollageCutRect[] = layout.rects.map((r) => ({
          id: `manual_${r.row}_${r.col}_${r.index}`,
          ...r,
        }));

        const { panels, blobs } = await cropCollageByRects(project.id, blobToCrop, cutRects);
        for (const b of blobs) {
          await saveMediaBlobToDb(b);
        }

        const layoutSummary = layout.exactGrid
          ? `Manual: dipotong presisi menjadi ${panels.length} bagian (${layout.rows} baris × ${layout.cols} kolom).`
          : `Manual: dipotong presisi menjadi ${panels.length} bagian (${layout.rows} baris merata).`;
        setDetectionSummary(layoutSummary);

        onUpdateProject(
          (prev) => {
            const paired = buildPairedState(prev, panels, panels.length > 1);
            return {
              ...prev,
              collageCropMode: 'grid',
              collageTargetCount: finalCount,
              collageGrid: {
                ...prev.collageGrid,
                rows: Math.max(1, Math.min(12, layout.rows)),
                cols: Math.max(1, Math.min(12, layout.cols)),
              },
              collageCutRects: cutRects,
              cutPanels: paired.cutPanels,
              scenes: paired.scenes,
            };
          },
          true,
        );
        setSelectedRectId(cutRects[0]?.id ?? null);
        await onRefreshMediaBytes(project.id);

        onNotify(
          'success',
          `Kolase terpotong tepat ${panels.length} bagian!`,
          layout.exactGrid
            ? `Susunan ${layout.rows} baris × ${layout.cols} kolom, langsung dipasangkan ke adegan.`
            : `Dibagi merata ke ${layout.rows} baris, langsung dipasangkan ke adegan.`,
        );
      } catch (err) {
        onNotify(
          'error',
          'Gagal memotong kolase manual',
          err instanceof Error ? err.message : undefined,
        );
      } finally {
        setProcessingAuto(false);
      }
    },
    [
      onNotify,
      onRefreshMediaBytes,
      onUpdateProject,
      parsedManualCount,
      project.collageBlobId,
      project.collageGrid.gapPx,
      project.collageGrid.outerMarginPx,
      project.collageHeight,
      project.collageWidth,
      project.id,
    ],
  );

  // Draw collage + adjustable cut lines when adjuster is visible
  useEffect(() => {
    if (!showLineAdjuster) return;
    const canvas = previewCanvasRef.current;
    if (!canvas || !collageBlobState.url || !project.collageWidth || !project.collageHeight) return;

    const img = new Image();
    img.onload = () => {
      const maxPreview = 720;
      const scale = Math.min(1, maxPreview / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      if (cropMode === 'auto' && activeRects.length > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(6, 9, 15, 0.36)';
        ctx.fillRect(0, 0, w, h);
        for (const rect of activeRects) {
          const rx = rect.x * scale;
          const ry = rect.y * scale;
          const rw = rect.width * scale;
          const rh = rect.height * scale;
          ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, rx, ry, rw, rh);
        }
        ctx.restore();
      }

      ctx.save();
      for (let idx = 0; idx < activeRects.length; idx += 1) {
        const rect = activeRects[idx];
        const rx = rect.x * scale;
        const ry = rect.y * scale;
        const rw = rect.width * scale;
        const rh = rect.height * scale;
        const isSelected = cropMode === 'auto' && selectedRect?.id === rect.id;

        ctx.strokeStyle = isSelected ? '#f59e0b' : '#22d3ee';
        ctx.lineWidth = isSelected ? 3 : 2;
        ctx.setLineDash(isSelected ? [] : [6, 4]);
        ctx.strokeRect(rx, ry, rw, rh);

        if (isSelected) {
          ctx.setLineDash([]);
          ctx.fillStyle = '#f59e0b';
          const handleW = 24;
          const handleThick = 6;
          ctx.fillRect(rx + rw / 2 - handleW / 2, ry - handleThick / 2, handleW, handleThick);
          ctx.fillRect(rx + rw / 2 - handleW / 2, ry + rh - handleThick / 2, handleW, handleThick);
          ctx.fillRect(rx - handleThick / 2, ry + rh / 2 - handleW / 2, handleThick, handleW);
          ctx.fillRect(rx + rw - handleThick / 2, ry + rh / 2 - handleW / 2, handleThick, handleW);
        }

        ctx.setLineDash([]);
        ctx.fillStyle = isSelected ? '#f59e0b' : 'rgba(11, 14, 20, 0.85)';
        ctx.fillRect(rx + 6, ry + 6, 32, 22);
        ctx.fillStyle = isSelected ? '#090c12' : '#22d3ee';
        ctx.font = '700 12px Plus Jakarta Sans, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`#${idx + 1}`, rx + 22, ry + 17);
      }
      ctx.restore();
    };
    img.src = collageBlobState.url;
  }, [
    activeRects,
    collageBlobState.url,
    cropMode,
    project.collageHeight,
    project.collageWidth,
    selectedRect?.id,
    showLineAdjuster,
  ]);

  const toImageCoords = (e: React.PointerEvent<HTMLCanvasElement>): { ix: number; iy: number } | null => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !project.collageWidth || !project.collageHeight) return null;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    const ix = ((e.clientX - bounds.left) / bounds.width) * project.collageWidth;
    const iy = ((e.clientY - bounds.top) / bounds.height) * project.collageHeight;
    return { ix, iy };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (cropMode !== 'auto' || activeRects.length === 0 || !project.collageWidth || !project.collageHeight) {
      return;
    }
    const coords = toImageCoords(e);
    const canvas = previewCanvasRef.current;
    if (!coords || !canvas) return;

    const bounds = canvas.getBoundingClientRect();
    const pxPerImageX = bounds.width / project.collageWidth;
    const hitTol = 20 / Math.max(0.1, pxPerImageX);

    const orderedCandidates = selectedRect
      ? [selectedRect, ...activeRects.filter((r) => r.id !== selectedRect.id)]
      : activeRects;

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

    setSelectedRectId(hitRect.id);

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
      const snapTol = Math.max(12, Math.round(Math.max(project.collageWidth, project.collageHeight) * 0.025));

      for (const other of activeRects) {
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

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || !project.collageWidth || !project.collageHeight) return;
    const coords = toImageCoords(e);
    if (!coords) return;

    const maxW = project.collageWidth;
    const maxH = project.collageHeight;
    const minSize = 24;
    const dx = Math.round(coords.ix - drag.startPointerX);
    const dy = Math.round(coords.iy - drag.startPointerY);

    onUpdateProject((prev) => {
      const baseList = [...(prev.collageCutRects ?? activeRects)];
      const updated = baseList.map((r) => {
        if (r.id === drag.rectId) {
          const o = drag.origRect;
          if (drag.edge === 'move') {
            const nx = Math.max(0, Math.min(maxW - o.width, o.x + dx));
            const ny = Math.max(0, Math.min(maxH - o.height, o.y + dy));
            return { ...r, x: nx, y: ny };
          }
          if (drag.edge === 'left') {
            const nx = Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx));
            return { ...r, x: nx, width: o.x + o.width - nx };
          }
          if (drag.edge === 'right') {
            const nRight = Math.max(o.x + minSize, Math.min(maxW, o.x + o.width + dx));
            return { ...r, width: nRight - o.x };
          }
          if (drag.edge === 'top') {
            const ny = Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy));
            return { ...r, y: ny, height: o.y + o.height - ny };
          }
          if (drag.edge === 'bottom') {
            const nBottom = Math.max(o.y + minSize, Math.min(maxH, o.y + o.height + dy));
            return { ...r, height: nBottom - o.y };
          }
        }

        const linked = drag.linkedEdges.find((l) => l.rectId === r.id);
        if (linked) {
          const o = drag.origRect;
          const targetX =
            drag.edge === 'left'
              ? Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx))
              : Math.max(o.x + minSize, Math.min(maxW, o.x + o.width + dx));
          const targetY =
            drag.edge === 'top'
              ? Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy))
              : Math.max(o.y + minSize, Math.min(maxH, o.y + o.height + dy));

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
      return {
        ...prev,
        collageCutRects: updated,
      };
    });
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    try {
      previewCanvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleUploadCollage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const error = validateImageFile(file);
    if (error) {
      onNotify('error', 'Gambar tidak valid', error);
      return;
    }

    try {
      const dims = await probeImageDimensions(file);
      const blobId = createId('collage');
      await saveMediaBlobToDb({
        id: blobId,
        projectId: project.id,
        kind: 'collage',
        mimeType: file.type || 'image/jpeg',
        name: file.name,
        size: file.size,
        blob: file,
        createdAt: Date.now(),
      });

      onUpdateProject(
        (prev) => ({
          ...prev,
          collageBlobId: blobId,
          collageFileName: file.name,
          collageWidth: dims.width,
          collageHeight: dims.height,
        }),
        true,
      );

      if (cropMode === 'auto') {
        // Automatic one-step detect + crop + pair immediately!
        await runFullAutoDetectAndCrop(file, sensitivity);
      } else {
        // Manual count mode: immediately slice into the exact requested piece count!
        await runManualCountCrop(parsedManualCount, file, dims);
        setShowLineAdjuster(true);
      }
    } catch (err) {
      onNotify('error', 'Gagal memproses kolase', err instanceof Error ? err.message : undefined);
    }
  };

  const handleRecropAdjustedLines = async () => {
    if (!project.collageBlobId) {
      onNotify('warning', 'Unggah gambar kolase terlebih dahulu');
      return;
    }
    if (activeRects.length === 0) return;

    setProcessingAuto(true);
    try {
      const collageRecord = await getMediaBlobFromDb(project.collageBlobId);
      if (!collageRecord) {
        throw new Error('File kolase tidak ditemukan di penyimpanan lokal.');
      }
      const { panels, blobs } = await cropCollageByRects(
        project.id,
        collageRecord.blob,
        activeRects,
      );

      for (const b of blobs) {
        await saveMediaBlobToDb(b);
      }

      onUpdateProject(
        (prev) => {
          const paired = buildPairedState(prev, panels, panels.length > 1);
          return {
            ...prev,
            cutPanels: paired.cutPanels,
            scenes: paired.scenes,
          };
        },
        true,
      );
      await onRefreshMediaBytes(project.id);
      onNotify(
        'success',
        `${panels.length} panel berhasil dipotong & diperbarui`,
        'Hasil potongan sudah langsung terpasang pada adegan.',
      );
    } catch (err) {
      onNotify('error', 'Gagal memotong kolase', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingAuto(false);
    }
  };

  const handleSplitSelectedRect = (direction: 'vertical' | 'horizontal') => {
    if (!selectedRect) return;
    onUpdateProject((prev) => {
      const list = [...(prev.collageCutRects ?? activeRects)];
      const idx = list.findIndex((r) => r.id === selectedRect.id);
      if (idx < 0) return prev;
      const target = list[idx];
      let first: CollageCutRect;
      let second: CollageCutRect;

      if (direction === 'vertical') {
        const halfW = Math.max(12, Math.floor(target.width / 2));
        first = { ...target, width: halfW };
        second = {
          ...target,
          id: createId('rect'),
          x: target.x + halfW,
          width: Math.max(12, target.width - halfW),
        };
      } else {
        const halfH = Math.max(12, Math.floor(target.height / 2));
        first = { ...target, height: halfH };
        second = {
          ...target,
          id: createId('rect'),
          y: target.y + halfH,
          height: Math.max(12, target.height - halfH),
        };
      }

      const next = [...list];
      next.splice(idx, 1, first, second);
      return {
        ...prev,
        collageCropMode: 'auto',
        collageCutRects: next.map((r, i) => ({ ...r, index: i })),
      };
    }, true);
    onNotify('success', direction === 'vertical' ? 'Panel dibagi kiri-kanan' : 'Panel dibagi atas-bawah');
  };

  const handleDeleteSelectedRect = () => {
    if (!selectedRect || activeRects.length <= 1) return;
    onUpdateProject((prev) => {
      const next = (prev.collageCutRects ?? activeRects)
        .filter((r) => r.id !== selectedRect.id)
        .map((r, i) => ({ ...r, index: i }));
      return {
        ...prev,
        collageCropMode: 'auto',
        collageCutRects: next,
      };
    }, true);
    setSelectedRectId(null);
  };

  const handleAddExtraRect = () => {
    if (!project.collageWidth || !project.collageHeight) return;
    const w = Math.round(project.collageWidth * 0.35);
    const h = Math.round(project.collageHeight * 0.35);
    const newRect: CollageCutRect = {
      id: createId('rect'),
      index: activeRects.length,
      row: 0,
      col: 0,
      x: Math.round((project.collageWidth - w) / 2),
      y: Math.round((project.collageHeight - h) / 2),
      width: w,
      height: h,
    };
    onUpdateProject((prev) => ({
      ...prev,
      collageCropMode: 'auto',
      collageCutRects: [...(prev.collageCutRects ?? activeRects), newRect],
    }), true);
    setSelectedRectId(newRect.id);
  };

  const handleMovePanel = (from: number, to: number) => {
    onUpdateProject((prev) => {
      const list = [...prev.cutPanels];
      if (to < 0 || to >= list.length) return prev;
      const [item] = list.splice(from, 1);
      list.splice(to, 0, item);
      return {
        ...prev,
        cutPanels: list.map((p, idx) => ({ ...p, order: idx })),
      };
    }, true);
  };

  const handleRemovePanelItem = (panelId: string) => {
    onUpdateProject((prev) => {
      const removed = prev.cutPanels.find((p) => p.id === panelId);
      const nextPanels = prev.cutPanels
        .filter((p) => p.id !== panelId)
        .map((p, i) => ({ ...p, order: i }));
      const nextScenes = removed
        ? prev.scenes.map((sc) =>
            sc.imageBlobId === removed.blobId ? { ...sc, imageBlobId: null, imageName: null } : sc,
          )
        : prev.scenes;
      return {
        ...prev,
        cutPanels: nextPanels,
        scenes: nextScenes,
      };
    }, true);
  };

  const handleAssignPanelToScene = (panelId: string, blobId: string, sceneId: string) => {
    onUpdateProject(
      (prev) => ({
        ...prev,
        cutPanels: prev.cutPanels.map((p) =>
          p.id === panelId ? { ...p, assignedSceneId: sceneId } : p,
        ),
        scenes: prev.scenes.map((sc) =>
          sc.id === sceneId
            ? {
                ...sc,
                imageBlobId: blobId,
                imageName: `Panel Kolase`,
                motionType: sc.motionType || 'auto',
              }
            : sc,
        ),
      }),
      true,
    );
    onNotify('success', 'Panel dipasangkan ke adegan');
  };

  const handleSyncAllPanelsToScenes = (expandToAllPanels: boolean) => {
    if (project.cutPanels.length === 0) {
      onNotify('warning', 'Belum ada panel hasil potongan');
      return;
    }
    onUpdateProject(
      (prev) => {
        const paired = buildPairedState(prev, prev.cutPanels, expandToAllPanels);
        return {
          ...prev,
          cutPanels: paired.cutPanels,
          scenes: paired.scenes,
        };
      },
      true,
    );
    onNotify(
      'success',
      expandToAllPanels
        ? `${project.cutPanels.length} panel dipasangkan ke ${project.cutPanels.length} adegan!`
        : `Panel dipasangkan ke ${project.scenes.length} adegan cerita`,
    );
  };

  const handleManualSceneImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !manualTargetSceneId) return;

    const err = validateImageFile(file);
    if (err) {
      onNotify('error', 'Gambar tidak valid', err);
      return;
    }

    const blobId = createId('sceneimg');
    await saveMediaBlobToDb({
      id: blobId,
      projectId: project.id,
      kind: 'scene_image',
      mimeType: file.type || 'image/jpeg',
      name: file.name,
      size: file.size,
      blob: file,
      createdAt: Date.now(),
    });

    onUpdateProject(
      (prev) => ({
        ...prev,
        scenes: prev.scenes.map((sc) =>
          sc.id === manualTargetSceneId
            ? { ...sc, imageBlobId: blobId, imageName: `${file.name} (${formatBytes(file.size)})` }
            : sc,
        ),
      }),
      true,
    );
    await onRefreshMediaBytes(project.id);
    onNotify('success', 'Gambar adegan diganti secara manual', file.name);
  };

  return (
    <div className="page-stack">
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h1 className="card-title">Kolase Pintar (Otomatis Potong &amp; Pasang)</h1>
          </div>
          {project.cutPanels.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() =>
                onUpdateProject(
                  (prev) => ({
                    ...prev,
                    collageBlobId: null,
                    collageFileName: null,
                    collageWidth: null,
                    collageHeight: null,
                    collageCutRects: [],
                    cutPanels: [],
                  }),
                  true,
                )
              }
            >
              <Trash2 size={14} />
              <span>Hapus Semua ({project.cutPanels.length})</span>
            </button>
          )}
        </div>

        {/* Pilihan Mode Pemotongan: Otomatis vs Manual (Angka Potongan) */}
        <div
          className="scene-card-item selected"
          style={{
            gap: 10,
            marginBottom: 14,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
            Pilih Cara Memotong Kolase
          </div>

          <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              className={`btn ${cropMode === 'auto' ? 'btn-primary' : 'btn-ghost'}`}
              style={{
                border:
                  cropMode === 'auto'
                    ? '1px solid rgba(52, 211, 153, 0.55)'
                    : '1px solid var(--border-subtle)',
              }}
              aria-pressed={cropMode === 'auto'}
              onClick={() => {
                onUpdateProject((prev) => ({ ...prev, collageCropMode: 'auto' }), true);
              }}
            >
              <Sparkles size={16} />
              <span>Otomatis</span>
            </button>

            <button
              type="button"
              className={`btn ${cropMode === 'grid' ? 'btn-cyan' : 'btn-ghost'}`}
              style={{
                border:
                  cropMode === 'grid'
                    ? '1px solid rgba(34, 211, 238, 0.55)'
                    : '1px solid var(--border-subtle)',
              }}
              aria-pressed={cropMode === 'grid'}
              onClick={() => {
                onUpdateProject(
                  (prev) => ({
                    ...prev,
                    collageCropMode: 'grid',
                    collageTargetCount: prev.collageTargetCount ?? parsedManualCount,
                  }),
                  true,
                );
              }}
            >
              <Scissors size={16} />
              <span>Manual (Angka)</span>
            </button>
          </div>

          {cropMode === 'grid' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field-group" style={{ gap: 6 }}>
                <label
                  className="field-label"
                  htmlFor="collage-manual-count"
                  style={{ fontSize: '0.84rem' }}
                >
                  <span>Jumlah Potongan Kolase (1–100)</span>
                  <strong style={{ color: '#67e8f9' }}>
                    {parsedManualCount} bagian
                  </strong>
                </label>

                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    id="collage-manual-count"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100}
                    className="input-control"
                    style={{ flex: 1, fontSize: '1rem', fontWeight: 700 }}
                    placeholder="Contoh: 30"
                    value={manualCountDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setManualCountDraft(raw);
                      const num = Math.round(Number(raw));
                      if (raw.trim() !== '' && Number.isFinite(num) && num >= 1) {
                        const clamped = Math.min(100, num);
                        onUpdateProject((prev) => ({
                          ...prev,
                          collageCropMode: 'grid',
                          collageTargetCount: clamped,
                        }));
                      }
                    }}
                    onBlur={() => {
                      const num = Math.round(Number(manualCountDraft));
                      const clamped = Number.isFinite(num) && num >= 1 ? Math.min(100, num) : savedTargetCount;
                      setManualCountDraft(String(clamped));
                      onUpdateProject(
                        (prev) => ({
                          ...prev,
                          collageCropMode: 'grid',
                          collageTargetCount: clamped,
                        }),
                        true,
                      );
                    }}
                  />

                  <button
                    type="button"
                    className="btn btn-cyan"
                    disabled={!project.collageBlobId || processingAuto}
                    onClick={() => void runManualCountCrop(parsedManualCount)}
                  >
                    <Scissors size={16} />
                    <span>Potong {parsedManualCount}</span>
                  </button>
                </div>
              </div>

              <div className="row-wrap" style={{ gap: 6 }}>
                {[4, 6, 9, 12, 16, 20, 25, 30].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`scene-chip ${parsedManualCount === preset ? 'active' : ''}`}
                    style={{ minHeight: 36, padding: '4px 12px', fontSize: '0.8rem' }}
                    onClick={() => {
                      setManualCountDraft(String(preset));
                      onUpdateProject(
                        (prev) => ({
                          ...prev,
                          collageCropMode: 'grid',
                          collageTargetCount: preset,
                        }),
                        true,
                      );
                      if (project.collageBlobId) {
                        void runManualCountCrop(preset);
                      }
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                {manualLayout.exactGrid
                  ? `Perkiraan susunan: ${manualLayout.rows} baris × ${manualLayout.cols} kolom = ${parsedManualCount} potongan.`
                  : `Perkiraan susunan: ${parsedManualCount} potongan dibagi merata dalam ${manualLayout.rows} baris.`}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
              Aplikasi mendeteksi garis pembatas kolase secara otomatis dan langsung memasangkan semua panel ke adegan.
            </div>
          )}
        </div>

        {/* Primary Action Buttons */}
        <div className="grid-2" style={{ gap: 10 }}>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={processingAuto}
            onClick={() => uploadCollageRef.current?.click()}
          >
            <Upload size={18} />
            <span>
              {processingAuto
                ? 'Memotong Kolase Otomatis...'
                : project.collageBlobId
                  ? 'Pilih Kolase Baru dari Galeri'
                  : 'Pilih Kolase dari Galeri'}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-cyan btn-lg"
            disabled={project.cutPanels.length === 0 || processingAuto}
            onClick={() => handleSyncAllPanelsToScenes(true)}
          >
            <Link2 size={18} />
            <span>
              {project.cutPanels.length !== project.scenes.length
                ? `Pasangkan & Jadikan ${project.cutPanels.length} Adegan`
                : `Cocokkan Ulang ke Cerita (${project.scenes.length} Adegan)`}
            </span>
          </button>
        </div>

        <input
          ref={uploadCollageRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleUploadCollage}
        />

        {project.collageFileName && (
          <div className="row-wrap" style={{ marginTop: 12 }}>
            <span className="badge badge-cyan">{project.collageFileName}</span>
            {project.collageWidth && project.collageHeight && (
              <span className="badge">
                {project.collageWidth}×{project.collageHeight} px
              </span>
            )}
            {detectionSummary && (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {detectionSummary}
              </span>
            )}
          </div>
        )}
      </section>

      {/* Hasil Potongan Otomatis */}
      {project.cutPanels.length > 0 && (
        <section className="studio-card">
          <div className="studio-card-header">
            <div>
              <h2 className="card-title">
                Hasil Potongan Panel ({project.cutPanels.length})
              </h2>
            </div>
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-sm"
                disabled={!project.collageBlobId || processingAuto}
                onClick={() =>
                  cropMode === 'grid'
                    ? void runManualCountCrop(parsedManualCount)
                    : void runFullAutoDetectAndCrop(undefined, sensitivity)
                }
              >
                {cropMode === 'grid' ? <Scissors size={14} /> : <Sparkles size={14} />}
                <span>
                  {cropMode === 'grid'
                    ? `Potong Ulang (${parsedManualCount} Bagian)`
                    : 'Deteksi & Potong Ulang Otomatis'}
                </span>
              </button>
            </div>
          </div>

          <div className="grid-3">
            {project.cutPanels.map((panel, idx) => (
              <PanelThumbnail
                key={panel.id}
                panel={panel}
                index={idx}
                total={project.cutPanels.length}
                scenes={project.scenes}
                onMove={handleMovePanel}
                onAssignScene={handleAssignPanelToScene}
                onRemovePanel={handleRemovePanelItem}
                onOpenLineEditor={(panelIdx) => {
                  const targetRect = activeRects[panelIdx];
                  if (targetRect) setSelectedRectId(targetRect.id);
                  setShowLineAdjuster(true);
                }}
              />
            ))}
          </div>
        </section>
      )}

      {/* Penyesuaian Garis Potong (Opsional / Collapsible) */}
      {project.collageBlobId && (
        <section className="studio-card">
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => setShowLineAdjuster((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <SlidersHorizontal size={17} />
              <span>Sesuaikan Garis Potong &amp; Sensitivitas (Opsional)</span>
            </span>
            {showLineAdjuster ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>

          {showLineAdjuster && (
            <div className="grid-2" style={{ marginTop: 14 }}>
              <div className="page-stack">
                {cropMode === 'auto' ? (
                  <div className="scene-card-item">
                    <div className="field-group">
                      <label className="field-label" htmlFor="auto-sens-slider">
                        <span>Sensitivitas Deteksi Garis</span>
                        <strong>{sensitivity}%</strong>
                      </label>
                      <input
                        id="auto-sens-slider"
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        className="range-control"
                        value={sensitivity}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          onUpdateProject((prev) => ({ ...prev, collageSensitivity: val }));
                        }}
                      />
                    </div>

                    <div className="row-wrap">
                      <button
                        type="button"
                        className="btn btn-cyan btn-sm"
                        disabled={processingAuto}
                        onClick={() => void runFullAutoDetectAndCrop(undefined, sensitivity)}
                      >
                        <Sparkles size={14} />
                        <span>Deteksi Ulang &amp; Potong</span>
                      </button>

                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={syncAdjacentLines}
                          onChange={(e) => setSyncAdjacentLines(e.target.checked)}
                        />
                        <span>Gerakkan garis bersama</span>
                      </label>
                    </div>

                    {selectedRect && (
                      <div className="row-wrap">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleSplitSelectedRect('vertical')}
                        >
                          <Columns2 size={14} />
                          <span>Bagi Kiri-Kanan</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleSplitSelectedRect('horizontal')}
                        >
                          <Rows2 size={14} />
                          <span>Bagi Atas-Bawah</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={handleAddExtraRect}
                        >
                          <Plus size={14} />
                          <span>Tambah Kotak</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={handleDeleteSelectedRect}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="scene-card-item">
                    <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      <div className="field-group">
                        <label className="field-label" htmlFor="grid-rows">
                          Jumlah Baris ({project.collageGrid.rows})
                        </label>
                        <input
                          id="grid-rows"
                          type="number"
                          min={1}
                          max={12}
                          className="input-control"
                          value={project.collageGrid.rows}
                          onChange={(e) => {
                            const nextRows = Math.max(1, Math.min(12, Number(e.target.value) || 1));
                            onUpdateProject((prev) => ({
                              ...prev,
                              collageTargetCount: undefined,
                              collageGrid: {
                                ...prev.collageGrid,
                                rows: nextRows,
                              },
                            }));
                          }}
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label" htmlFor="grid-cols">
                          Jumlah Kolom ({project.collageGrid.cols})
                        </label>
                        <input
                          id="grid-cols"
                          type="number"
                          min={1}
                          max={12}
                          className="input-control"
                          value={project.collageGrid.cols}
                          onChange={(e) => {
                            const nextCols = Math.max(1, Math.min(12, Number(e.target.value) || 1));
                            onUpdateProject((prev) => ({
                              ...prev,
                              collageTargetCount: undefined,
                              collageGrid: {
                                ...prev.collageGrid,
                                cols: nextCols,
                              },
                            }));
                          }}
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label">
                          Margin Luar ({project.collageGrid.outerMarginPx} px)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={160}
                          step={2}
                          className="range-control"
                          value={project.collageGrid.outerMarginPx}
                          onChange={(e) =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              collageGrid: {
                                ...prev.collageGrid,
                                outerMarginPx: Number(e.target.value),
                              },
                            }))
                          }
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label">
                          Jarak Panel ({project.collageGrid.gapPx} px)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={120}
                          step={2}
                          className="range-control"
                          value={project.collageGrid.gapPx}
                          onChange={(e) =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              collageGrid: {
                                ...prev.collageGrid,
                                gapPx: Number(e.target.value),
                              },
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={processingAuto || activeRects.length === 0}
                  onClick={handleRecropAdjustedLines}
                >
                  <RefreshCw size={16} />
                  <span>Terapkan Garis &amp; Potong Ulang ({activeRects.length} Panel)</span>
                </button>
              </div>

              <div className="canvas-frame-box" style={{ minHeight: 240 }}>
                {collageBlobState.url && (
                  <canvas
                    ref={previewCanvasRef}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onPointerCancel={handleCanvasPointerUp}
                    style={{
                      maxWidth: '100%',
                      maxHeight: 420,
                      objectFit: 'contain',
                      touchAction: cropMode === 'auto' ? 'none' : 'auto',
                      cursor: cropMode === 'auto' ? 'crosshair' : 'default',
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Penggantian Gambar Adegan Manual */}
      <section className="studio-card">
        <div className="studio-card-header">
          <div>
            <h2 className="card-title">Ganti Gambar Adegan Manual</h2>
          </div>
        </div>
        <div className="row-wrap">
          {project.scenes.map((sc, idx) => (
            <button
              key={sc.id}
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setManualTargetSceneId(sc.id);
                manualSceneUploadRef.current?.click();
              }}
            >
              <ImagePlus size={15} />
              <span>
                Adegan {idx + 1} {sc.imageBlobId ? '✓' : ''}
              </span>
            </button>
          ))}
          <input
            ref={manualSceneUploadRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleManualSceneImageUpload}
          />
        </div>
      </section>
    </div>
  );
};
