import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Link2,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  SquareDashedMousePointer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CollageBorderColorMode,
  CollageCategoryItem,
  CollageCellRatioPreset,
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
import {
  computeCollageCropRects,
  computeCollageRectsByCount,
  formatAspectRatioLabel,
  inferTemplateFromDetectedRects,
  replicateTemplateBoxAcrossGrid,
  resolveCellOutputDimensions,
  resolveCellTargetAspect,
  suggestGridDimensionsForCount,
} from '../utils/collageMath';
import { createId, formatBytes } from '../utils/format';
import { createDefaultSceneMotionFields } from '../utils/motionMath';
import { CollageLineEditor } from '../components/CollageLineEditor';
import {
  CollageTemplateEditor,
  type CollageTemplateState,
} from '../components/CollageTemplateEditor';

function getNextPhotoLabel(existing: CollageCategoryItem[]): string {
  const existingNames = new Set(existing.map((c) => c.name.trim().toLowerCase()));
  for (let i = 1; i <= 200; i += 1) {
    const candidate = `Foto ${i}`;
    if (!existingNames.has(candidate.toLowerCase())) return candidate;
  }
  return `Foto ${existing.length + 1}`;
}

interface KolasePageProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject, immediate?: boolean) => void;
  onRefreshMediaBytes: (projectId: string) => Promise<void>;
  onNotify: (level: 'success' | 'error' | 'warning' | 'info', title: string, detail?: string) => void;
}

const BORDER_MODE_OPTIONS: Array<{ id: CollageBorderColorMode; label: string }> = [
  { id: 'auto', label: 'Otomatis' },
  { id: 'white', label: 'Garis Putih' },
  { id: 'black', label: 'Garis Hitam' },
  { id: 'custom', label: 'Kustom' },
];

const RATIO_PRESET_OPTIONS: Array<{ id: CollageCellRatioPreset; label: string }> = [
  { id: 'auto', label: 'Otomatis' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:3', label: '4:3' },
  { id: '640x450', label: '640×450' },
  { id: 'custom', label: 'Kustom (L×T)' },
];

const PanelThumbnail: React.FC<{
  panel: CutPanelItem;
  index: number;
  total: number;
  scenes: StudioProject['scenes'];
  onMove: (panelId: string, dir: -1 | 1) => void;
  onAssignScene: (panelId: string, blobId: string, sceneId: string) => void;
  onRemovePanel: (panelId: string) => void;
  onOpenLineEditor: (panel: CutPanelItem, index: number) => void;
}> = ({ panel, index, total, scenes, onMove, onAssignScene, onRemovePanel, onOpenLineEditor }) => {
  const blobState = useMediaBlobUrl(panel.blobId);
  const assignedIdx = scenes.findIndex((s) => s.imageBlobId === panel.blobId);
  const ratioLabel = formatAspectRatioLabel(panel.width, panel.height);

  return (
    <div className="scene-card-item">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <div className="row-wrap" style={{ gap: 4 }}>
          <span className={`badge ${assignedIdx >= 0 ? 'badge-success' : 'badge-amber'}`}>
            {assignedIdx >= 0 ? `Panel ${index + 1} → A${assignedIdx + 1}` : `Panel #${index + 1}`}
          </span>
        </div>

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

      {/* Truthful full-frame preview (objectFit: 'contain') so no cropped edge is ever hidden */}
      <div
        style={{
          width: '100%',
          height: 158,
          background: '#05080b',
          border: '1px solid rgba(148, 163, 184, 0.14)',
          borderRadius: 10,
          overflow: 'hidden',
          display: 'grid',
          placeItems: 'center',
          padding: 4,
          position: 'relative',
        }}
      >
        {blobState.url ? (
          <img
            src={blobState.url}
            alt={`Potongan Panel ${index + 1}`}
            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }}
          />
        ) : (
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Memuat gambar...</span>
        )}
        <span
          style={{
            position: 'absolute',
            right: 6,
            bottom: 6,
            background: 'rgba(5, 8, 12, 0.86)',
            color: '#e2e8f0',
            padding: '2px 6px',
            borderRadius: 6,
            fontSize: '0.68rem',
            fontWeight: 600,
          }}
        >
          {panel.width}×{panel.height} • {ratioLabel}
        </span>
      </div>

      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap" style={{ gap: 4 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={index === 0}
            onClick={() => onMove(panel.id, -1)}
            aria-label={`Geser panel ${index + 1} ke kiri`}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={index === total - 1}
            onClick={() => onMove(panel.id, 1)}
            aria-label={`Geser panel ${index + 1} ke kanan`}
          >
            <ArrowRight size={14} />
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => onOpenLineEditor(panel, index)}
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

function mergePanelsForCategory(
  existing: CutPanelItem[],
  categoryId: string,
  newPanels: CutPanelItem[],
  appendMode: boolean,
): CutPanelItem[] {
  if (!appendMode) {
    return newPanels.map((p, idx) => ({ ...p, order: idx }));
  }
  const kept = existing.filter((p) => p.categoryId !== categoryId);
  return [...kept, ...newPanels].map((p, idx) => ({ ...p, order: idx }));
}

function buildPairedState(
  prev: StudioProject,
  panels: CutPanelItem[],
  matchExactPanelCount: boolean,
): { scenes: SceneItem[]; cutPanels: CutPanelItem[] } {
  let baseScenes = [...prev.scenes];
  if (panels.length > baseScenes.length) {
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
        imageScale: 1,
        imageOffsetX: 0,
        imageOffsetY: 0,
        imageFit: 'contain',
        ...createDefaultSceneMotionFields(order + 1),
        audioBlobId: null,
        audioName: null,
        audioDurationSec: null,
        audioVolume: prev.scenes[0]?.audioVolume ?? 1,
        durationSec: 4,
        transition: prev.scenes[0]?.transition ?? 'fade',
        transitionDurationSec: prev.scenes[0]?.transitionDurationSec ?? 0.6,
        subtitleStyleOverride: prev.scenes[0]?.subtitleStyleOverride,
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
      imageScale: 1,
      imageOffsetX: 0,
      imageOffsetY: 0,
      imageFit: 'contain' as const,
      motionType: sc.motionType || 'auto',
    };
  });

  const assignedMap = new Map<string, string>();
  panels.forEach((p, idx) => {
    const sceneId = nextScenes[idx]?.id;
    if (sceneId) assignedMap.set(p.id, sceneId);
  });

  const nextPanels = prev.cutPanels.map((p) =>
    assignedMap.has(p.id) ? { ...p, assignedSceneId: assignedMap.get(p.id) ?? null } : p,
  );

  return { scenes: nextScenes, cutPanels: nextPanels };
}

export const KolasePage: React.FC<KolasePageProps> = ({
  project,
  onUpdateProject,
  onRefreshMediaBytes,
  onNotify,
}) => {
  const uploadCollageRef = useRef<HTMLInputElement>(null);
  const manualSceneUploadRef = useRef<HTMLInputElement>(null);

  const [activeCategoryId, setActiveCategoryId] = useState<string | 'all'>('all');
  const [editorMode, setEditorMode] = useState<'template' | 'auto' | 'grid'>('template');
  const appendMode = true;
  const [manualTargetSceneId, setManualTargetSceneId] = useState<string>('');
  const [processingAuto, setProcessingAuto] = useState(false);
  const [processingLabel, setProcessingLabel] = useState<string | null>(null);
  const [selectedRectId, setSelectedRectId] = useState<string | null>(null);
  const [syncAdjacentLines, setSyncAdjacentLines] = useState(true);
  const [showLineAdjuster, setShowLineAdjuster] = useState(false);
  const [detectionSummary, setDetectionSummary] = useState<string | null>(null);
  const [templateState, setTemplateState] = useState<CollageTemplateState>({
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    rows: 2,
    cols: 2,
    gapX: 0,
    gapY: 0,
    maxBoxes: 4,
  });
  const templateInitBlobRef = useRef<string | null>(null);

  const categories = project.collageCategories ?? [];
  const activeCategory = useMemo(
    () =>
      activeCategoryId !== 'all'
        ? categories.find((c) => c.id === activeCategoryId) ?? null
        : null,
    [activeCategoryId, categories],
  );

  // Source collage shown in line adjuster: active category's collage if selected, else project's latest
  const editorBlobId = activeCategory?.collageBlobId ?? project.collageBlobId;
  const editorWidth = activeCategory?.collageWidth ?? project.collageWidth ?? 0;
  const editorHeight = activeCategory?.collageHeight ?? project.collageHeight ?? 0;
  const collageBlobState = useMediaBlobUrl(editorBlobId);

  const cropMode: CollageCropMode = project.collageCropMode ?? 'auto';
  const sensitivity = project.collageSensitivity ?? 60;
  const borderColorMode: CollageBorderColorMode = project.collageBorderColorMode ?? 'auto';
  const borderHex = project.collageBorderHex ?? '#ffffff';
  const strictBorderOnly =
    project.collageStrictBorderOnly ??
    (borderColorMode === 'white' || borderColorMode === 'black' || borderColorMode === 'custom');
  const insetPx = project.collageInsetPx ?? project.collageGrid.insetPx ?? 0;

  const targetCellRatio: CollageCellRatioPreset = project.collageGrid.targetCellRatio ?? 'auto';
  const targetCellWidth = project.collageGrid.targetCellWidth ?? 640;
  const targetCellHeight = project.collageGrid.targetCellHeight ?? 450;
  const lockOutputSize = Boolean(project.collageGrid.lockOutputSize);
  const marginX = project.collageGrid.outerMarginX ?? project.collageGrid.outerMarginPx;
  const marginY = project.collageGrid.outerMarginY ?? project.collageGrid.outerMarginPx;
  const gapX = project.collageGrid.gapX ?? project.collageGrid.gapPx;
  const gapY = project.collageGrid.gapY ?? project.collageGrid.gapPx;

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

  const targetCellAspect = useMemo(
    () => resolveCellTargetAspect(targetCellRatio, targetCellWidth, targetCellHeight),
    [targetCellHeight, targetCellRatio, targetCellWidth],
  );

  const outputTarget = useMemo(
    () => resolveCellOutputDimensions(project.collageGrid),
    [project.collageGrid],
  );

  // Initialize reference box #1 & exact photo count automatically from collage lines
  useEffect(() => {
    if (!editorBlobId || !editorWidth || !editorHeight) return;
    if (templateInitBlobRef.current === editorBlobId) return;
    templateInitBlobRef.current = editorBlobId;

    const existingFirst = project.collageCutRects?.[0];
    const desiredCount = Math.max(
      1,
      Math.min(100, project.collageTargetCount ?? project.collageGrid.rows * project.collageGrid.cols),
    );
    const suggested = suggestGridDimensionsForCount(
      editorWidth,
      editorHeight,
      desiredCount,
      targetCellAspect,
    );
    const initRows = project.collageGrid.rows > 0 ? project.collageGrid.rows : suggested.rows;
    const initCols = project.collageGrid.cols > 0 ? project.collageGrid.cols : suggested.cols;
    const safeRows = initRows * initCols >= desiredCount ? initRows : suggested.rows;
    const safeCols = initRows * initCols >= desiredCount ? initCols : suggested.cols;
    const initGapX = project.collageGrid.gapX ?? project.collageGrid.gapPx ?? 0;
    const initGapY = project.collageGrid.gapY ?? project.collageGrid.gapPx ?? 0;
    const initMarginX = project.collageGrid.outerMarginX ?? project.collageGrid.outerMarginPx ?? 0;
    const initMarginY = project.collageGrid.outerMarginY ?? project.collageGrid.outerMarginPx ?? 0;

    if (
      existingFirst &&
      existingFirst.x < editorWidth &&
      existingFirst.y < editorHeight &&
      existingFirst.width >= 16 &&
      existingFirst.height >= 16
    ) {
      setTemplateState({
        x: Math.round(existingFirst.x),
        y: Math.round(existingFirst.y),
        width: Math.min(editorWidth, Math.round(existingFirst.width)),
        height: Math.min(editorHeight, Math.round(existingFirst.height)),
        rows: safeRows,
        cols: safeCols,
        gapX: initGapX,
        gapY: initGapY,
        maxBoxes: safeRows * safeCols,
      });
      return;
    }

    const boxW = Math.max(
      16,
      Math.floor((editorWidth - initMarginX * 2 - initGapX * (safeCols - 1)) / safeCols),
    );
    const boxH = Math.max(
      16,
      Math.floor((editorHeight - initMarginY * 2 - initGapY * (safeRows - 1)) / safeRows),
    );
    setTemplateState({
      x: Math.max(0, Math.min(editorWidth - boxW, initMarginX)),
      y: Math.max(0, Math.min(editorHeight - boxH, initMarginY)),
      width: boxW,
      height: boxH,
      rows: safeRows,
      cols: safeCols,
      gapX: initGapX,
      gapY: initGapY,
      maxBoxes: safeRows * safeCols,
    });

    // Automatically scan divider lines in the background so photo count & Box #1 snap cleanly
    let cancelled = false;
    void (async () => {
      try {
        const rec = await getMediaBlobFromDb(editorBlobId);
        if (!rec || cancelled) return;
        const detected = await detectCollagePanelsFromBlob(rec.blob, sensitivity, {
          borderColorMode,
          customBorderHex: borderHex,
          strictBorderOnly,
          insetPx,
        });
        if (cancelled || detected.rects.length === 0) return;
        const inferred = inferTemplateFromDetectedRects(detected.rects, editorWidth, editorHeight);
        setTemplateState(inferred);
        setDetectionSummary(
          `Terdeteksi otomatis ${inferred.maxBoxes} foto (${inferred.rows} baris × ${inferred.cols} kolom) dari garis kolase.`,
        );
      } catch {
        // Keep initial fallback box cleanly if detection fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    borderColorMode,
    borderHex,
    editorBlobId,
    editorHeight,
    editorWidth,
    insetPx,
    project.collageCutRects,
    project.collageGrid.gapPx,
    project.collageGrid.gapX,
    project.collageGrid.gapY,
    project.collageGrid.outerMarginPx,
    project.collageGrid.outerMarginX,
    project.collageGrid.outerMarginY,
    project.collageGrid.rows,
    project.collageGrid.cols,
    project.collageTargetCount,
    sensitivity,
    strictBorderOnly,
    targetCellAspect,
  ]);

  const categoryPanelCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of project.cutPanels) {
      if (p.categoryId) {
        map[p.categoryId] = (map[p.categoryId] ?? 0) + 1;
      }
    }
    return map;
  }, [project.cutPanels]);

  const visiblePanels = project.cutPanels;

  const manualLayout = useMemo(() => {
    const previewW = editorWidth || 1080;
    const previewH = editorHeight || 1080;
    return computeCollageRectsByCount(previewW, previewH, parsedManualCount, {
      outerMarginX: marginX,
      outerMarginY: marginY,
      gapX,
      gapY,
      insetPx,
      targetCellAspect,
    });
  }, [editorWidth, editorHeight, gapX, gapY, insetPx, marginX, marginY, parsedManualCount, targetCellAspect]);

  const gridRects = useMemo<CollageCutRect[]>(() => {
    if (!editorWidth || !editorHeight) return [];
    const rawRects = project.collageTargetCount
      ? computeCollageRectsByCount(editorWidth, editorHeight, parsedManualCount, {
          outerMarginX: marginX,
          outerMarginY: marginY,
          gapX,
          gapY,
          insetPx,
          targetCellAspect,
        }).rects
      : computeCollageCropRects(editorWidth, editorHeight, {
          ...project.collageGrid,
          outerMarginX: marginX,
          outerMarginY: marginY,
          gapX,
          gapY,
          insetPx,
        });
    return rawRects.map((r) => ({
      id: `grid_${r.row}_${r.col}_${r.index}`,
      ...r,
    }));
  }, [
    editorHeight,
    editorWidth,
    gapX,
    gapY,
    insetPx,
    marginX,
    marginY,
    parsedManualCount,
    project.collageGrid,
    project.collageTargetCount,
    targetCellAspect,
  ]);

  const activeRects = useMemo<CollageCutRect[]>(() => {
    const saved = project.collageCutRects ?? [];
    if (saved.length > 0) return saved;
    return gridRects;
  }, [gridRects, project.collageCutRects]);

  const detectOptions = useMemo(
    () => ({
      borderColorMode,
      customBorderHex: borderHex,
      strictBorderOnly,
      insetPx,
    }),
    [borderColorMode, borderHex, insetPx, strictBorderOnly],
  );

  const ensureGridConfigUpdate = useCallback(
    (patch: Partial<StudioProject['collageGrid']>, clearCustomRects = true) => {
      onUpdateProject((prev) => ({
        ...prev,
        collageGrid: {
          ...prev.collageGrid,
          ...patch,
        },
        ...(clearCustomRects ? { collageCutRects: [] } : {}),
      }));
    },
    [onUpdateProject],
  );

  const processSingleCollageBlob = useCallback(
    async (
      blob: Blob,
      fileName: string,
      dims: { width: number; height: number },
      categoryId: string,
      categoryName: string,
      modeOverride?: CollageCropMode,
      countOverride?: number,
      sensOverride?: number,
      shouldAppend = appendMode,
    ): Promise<{ panelCount: number; summary: string; rects: CollageCutRect[] }> => {
      const mode = modeOverride ?? cropMode;
      const targetSens = sensOverride ?? sensitivity;
      const targetCount = Math.max(1, Math.min(100, Math.round(countOverride ?? parsedManualCount) || 1));

      const collageBlobId = createId('collage');
      await saveMediaBlobToDb({
        id: collageBlobId,
        projectId: project.id,
        kind: 'collage',
        mimeType: blob.type || 'image/jpeg',
        name: fileName,
        size: blob.size,
        blob,
        createdAt: Date.now(),
      });

      let cutRects: CollageCutRect[];
      let summary: string;
      let layoutRows = project.collageGrid.rows;
      let layoutCols = project.collageGrid.cols;

      if (mode === 'auto') {
        const detected = await detectCollagePanelsFromBlob(blob, targetSens, detectOptions);
        cutRects = detected.rects;
        summary = `${categoryName}: ${detected.summary}`;
      } else {
        const layout = computeCollageRectsByCount(dims.width, dims.height, targetCount, {
          outerMarginX: marginX,
          outerMarginY: marginY,
          gapX,
          gapY,
          insetPx,
          targetCellAspect,
        });
        layoutRows = Math.max(1, Math.min(20, layout.rows));
        layoutCols = Math.max(1, Math.min(20, layout.cols));
        cutRects = layout.rects.map((r) => ({
          id: `manual_${r.row}_${r.col}_${r.index}`,
          ...r,
        }));
        summary = layout.exactGrid
          ? `${categoryName}: Manual presisi ${cutRects.length} kotak (${layout.rows}×${layout.cols}).`
          : `${categoryName}: Manual ${cutRects.length} kotak (${layout.rows} baris merata).`;
      }

      const { panels, blobs } = await cropCollageByRects(project.id, blob, cutRects, {
        categoryId,
        categoryName,
        startOrder: 0,
        outputTarget: lockOutputSize ? outputTarget : null,
      });

      for (const b of blobs) {
        await saveMediaBlobToDb(b);
      }

      onUpdateProject((prev) => {
        const existingCats = prev.collageCategories ?? [];
        const hasCat = existingCats.some((c) => c.id === categoryId);
        const catEntry: CollageCategoryItem = {
          id: categoryId,
          name: categoryName,
          collageBlobId,
          collageFileName: fileName,
          collageWidth: dims.width,
          collageHeight: dims.height,
          panelCount: panels.length,
          createdAt: hasCat
            ? existingCats.find((c) => c.id === categoryId)?.createdAt ?? Date.now()
            : Date.now(),
        };

        const nextCats = shouldAppend
          ? hasCat
            ? existingCats.map((c) => (c.id === categoryId ? catEntry : c))
            : [...existingCats, catEntry]
          : [catEntry];

        const nextCutPanels = mergePanelsForCategory(prev.cutPanels, categoryId, panels, shouldAppend);
        // Update panelCount accurately for every category
        const syncedCats = nextCats.map((c) => ({
          ...c,
          panelCount: nextCutPanels.filter((p) => p.categoryId === c.id).length,
        }));

        const paired = buildPairedState(
          { ...prev, cutPanels: nextCutPanels },
          nextCutPanels,
          false,
        );

        return {
          ...prev,
          collageBlobId,
          collageFileName: fileName,
          collageWidth: dims.width,
          collageHeight: dims.height,
          collageCropMode: mode,
          collageSensitivity: targetSens,
          collageTargetCount: mode === 'grid' ? targetCount : prev.collageTargetCount,
          collageGrid:
            mode === 'grid'
              ? { ...prev.collageGrid, rows: layoutRows, cols: layoutCols }
              : prev.collageGrid,
          collageCutRects: cutRects,
          collageCategories: syncedCats,
          cutPanels: paired.cutPanels,
          scenes: paired.scenes,
        };
      }, true);

      return { panelCount: panels.length, summary, rects: cutRects };
    },
    [
      appendMode,
      cropMode,
      detectOptions,
      gapX,
      gapY,
      insetPx,
      lockOutputSize,
      marginX,
      marginY,
      onUpdateProject,
      outputTarget,
      parsedManualCount,
      project.collageGrid.cols,
      project.collageGrid.rows,
      project.id,
      sensitivity,
      targetCellAspect,
    ],
  );

  const handleUploadCollageFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0) return;

    for (const file of fileList) {
      const err = validateImageFile(file);
      if (err) {
        onNotify('error', 'Gambar tidak valid', err);
        return;
      }
    }

    // Mode "Kotak Acuan (1 -> Semua)": tampilkan pratinjau langsung agar user pilih 1 kotak dulu!
    if (editorMode === 'template') {
      setProcessingAuto(true);
      try {
        const workingCats = appendMode ? [...categories] : [];
        let firstCatId = '';
        let firstBlobId = '';
        let firstFileName = '';
        let firstDims = { width: 0, height: 0 };

        for (let i = 0; i < fileList.length; i += 1) {
          const file = fileList[i];
          setProcessingLabel(`Memuat ${i + 1}/${fileList.length}: ${file.name}...`);
          const dims = await probeImageDimensions(file);
          const collageBlobId = createId('collage');
          await saveMediaBlobToDb({
            id: collageBlobId,
            projectId: project.id,
            kind: 'collage',
            mimeType: file.type || 'image/jpeg',
            name: file.name,
            size: file.size,
            blob: file,
            createdAt: Date.now() + i,
          });

          const catId = createId('cat');
          const catName = getNextPhotoLabel(workingCats);

          const catEntry: CollageCategoryItem = {
            id: catId,
            name: catName,
            collageBlobId,
            collageFileName: file.name,
            collageWidth: dims.width,
            collageHeight: dims.height,
            panelCount: 0,
            createdAt: Date.now() + i,
          };

          const existingIdx = workingCats.findIndex((c) => c.id === catId);
          if (existingIdx >= 0) {
            workingCats[existingIdx] = {
              ...workingCats[existingIdx],
              collageBlobId,
              collageFileName: file.name,
              collageWidth: dims.width,
              collageHeight: dims.height,
            };
          } else {
            workingCats.push(catEntry);
          }

          if (i === 0) {
            firstCatId = catId;
            firstBlobId = collageBlobId;
            firstFileName = file.name;
            firstDims = dims;
          }
        }

        // Preserve any previous panels if appendMode is ON
        const keptPanels = appendMode ? project.cutPanels : [];
        const syncedCats = workingCats.map((c) => ({
          ...c,
          panelCount: keptPanels.filter((p) => p.categoryId === c.id).length,
        }));

        onUpdateProject(
          (prev) => ({
            ...prev,
            collageBlobId: firstBlobId,
            collageFileName: firstFileName,
            collageWidth: firstDims.width,
            collageHeight: firstDims.height,
            collageCropMode: 'grid',
            collageCutRects: [],
            collageCategories: syncedCats,
            cutPanels: keptPanels,
          }),
          true,
        );

        let autoDetectedMsg = '';
        if (firstBlobId && firstDims.width > 0 && firstDims.height > 0) {
          try {
            setProcessingLabel('Mendeteksi garis & jumlah foto otomatis...');
            const firstRec = await getMediaBlobFromDb(firstBlobId);
            if (firstRec) {
              const detected = await detectCollagePanelsFromBlob(firstRec.blob, sensitivity, detectOptions);
              if (detected.rects.length > 0) {
                const inferred = inferTemplateFromDetectedRects(
                  detected.rects,
                  firstDims.width,
                  firstDims.height,
                );
                templateInitBlobRef.current = firstBlobId;
                setTemplateState(inferred);
                autoDetectedMsg = `Terdeteksi otomatis ${inferred.maxBoxes} foto (${inferred.rows} baris × ${inferred.cols} kolom). `;
              }
            }
          } catch {
            templateInitBlobRef.current = null;
          }
        } else {
          templateInitBlobRef.current = null;
        }

        setActiveCategoryId(firstCatId);
        setDetectionSummary(
          fileList.length > 1
            ? `${autoDetectedMsg}${fileList.length} foto kolase siap. Sesuaikan kotak kuning (#1) bila perlu, lalu klik "Terapkan ke Semua Foto".`
            : `${autoDetectedMsg}Sesuaikan kotak kuning (#1) pakai jari bila perlu, lalu klik "Lakukan untuk Semua".`,
        );
        await onRefreshMediaBytes(project.id);
        onNotify(
          'info',
          fileList.length > 1
            ? `${fileList.length} foto masuk! ${autoDetectedMsg ? autoDetectedMsg.trim() : 'Pratinjau siap.'}`
            : autoDetectedMsg
              ? autoDetectedMsg.trim()
              : 'Pratinjau kolase siap!',
          'Jumlah foto dihitung otomatis dari garis kolase & ukuran Kotak #1.',
        );
      } catch (err) {
        onNotify('error', 'Gagal memuat kolase', err instanceof Error ? err.message : undefined);
      } finally {
        setProcessingAuto(false);
        setProcessingLabel(null);
      }
      return;
    }

    setProcessingAuto(true);
    try {
      const workingCats = appendMode ? [...categories] : [];
      let totalAddedPanels = 0;
      let lastCategoryId = activeCategory?.id ?? '';
      let lastRects: CollageCutRect[] = [];
      let lastSummary = '';

      for (let i = 0; i < fileList.length; i += 1) {
        const file = fileList[i];
        setProcessingLabel(`Memotong ${i + 1}/${fileList.length}: ${file.name}...`);
        const dims = await probeImageDimensions(file);

        const catId = createId('cat');
        const catName = getNextPhotoLabel(workingCats);
        workingCats.push({
          id: catId,
          name: catName,
          collageBlobId: null,
          collageFileName: file.name,
          collageWidth: dims.width,
          collageHeight: dims.height,
          panelCount: 0,
          createdAt: Date.now() + i,
        });

        const res = await processSingleCollageBlob(
          file,
          file.name,
          dims,
          catId,
          catName,
          editorMode === 'auto' ? 'auto' : 'grid',
          parsedManualCount,
          sensitivity,
          appendMode || i > 0,
        );
        totalAddedPanels += res.panelCount;
        lastCategoryId = catId;
        lastRects = res.rects;
        lastSummary = res.summary;
      }

      setActiveCategoryId(fileList.length > 1 ? 'all' : lastCategoryId);
      setSelectedRectId(lastRects[0]?.id ?? null);
      setDetectionSummary(
        fileList.length > 1
          ? `Selesai: ${fileList.length} foto kolase berhasil dipotong (${totalAddedPanels} panel masuk ke galeri).`
          : lastSummary,
      );
      await onRefreshMediaBytes(project.id);

      onNotify(
        'success',
        fileList.length > 1
          ? `${fileList.length} foto kolase (${totalAddedPanels} panel) ditambahkan!`
          : `${totalAddedPanels} panel presisi berhasil dipotong!`,
        'Semua hasil potongan tersimpan rapi dalam galeri.',
      );
    } catch (err) {
      onNotify('error', 'Gagal memproses kolase', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingAuto(false);
      setProcessingLabel(null);
    }
  };

  const handleApplyTemplateToActive = async (
    rects: CollageCutRect[],
    tpl: CollageTemplateState,
  ) => {
    const targetBlobId = activeCategory?.collageBlobId ?? project.collageBlobId;
    if (!targetBlobId) {
      onNotify('warning', 'Pilih gambar kolase terlebih dahulu');
      return;
    }

    setProcessingAuto(true);
    setProcessingLabel(`Memotong ${rects.length} kotak mengikuti Kotak #1...`);
    try {
      const rec = await getMediaBlobFromDb(targetBlobId);
      if (!rec) throw new Error('File kolase tidak ditemukan di penyimpanan lokal.');
      const dims = await probeImageDimensions(rec.blob);
      const targetCatId =
        activeCategory?.id ??
        categories[categories.length - 1]?.id ??
        createId('cat');
      const targetCatName =
        activeCategory?.name ??
        categories[categories.length - 1]?.name ??
        'Foto 1';

      const { panels, blobs } = await cropCollageByRects(project.id, rec.blob, rects, {
        categoryId: targetCatId,
        categoryName: targetCatName,
        startOrder: 0,
        outputTarget: lockOutputSize ? outputTarget : null,
      });
      for (const b of blobs) {
        await saveMediaBlobToDb(b);
      }

      onUpdateProject((prev) => {
        const existingCats = prev.collageCategories ?? [];
        const hasCat = existingCats.some((c) => c.id === targetCatId);
        const nextCutPanels = mergePanelsForCategory(
          prev.cutPanels,
          targetCatId,
          panels,
          appendMode,
        );
        const baseCats = hasCat
          ? existingCats
          : [
              ...existingCats,
              {
                id: targetCatId,
                name: targetCatName,
                collageBlobId: targetBlobId,
                collageFileName: rec.name,
                collageWidth: dims.width,
                collageHeight: dims.height,
                panelCount: panels.length,
                createdAt: Date.now(),
              },
            ];
        const syncedCats = baseCats.map((c) => ({
          ...c,
          panelCount: nextCutPanels.filter((p) => p.categoryId === c.id).length,
        }));
        const paired = buildPairedState(
          { ...prev, cutPanels: nextCutPanels },
          nextCutPanels,
          false,
        );

        return {
          ...prev,
          collageCropMode: 'grid',
          collageTargetCount: tpl.maxBoxes,
          collageGrid: {
            ...prev.collageGrid,
            rows: tpl.rows,
            cols: tpl.cols,
            outerMarginX: tpl.x,
            outerMarginY: tpl.y,
            gapX: tpl.gapX,
            gapY: tpl.gapY,
          },
          collageCutRects: rects,
          collageCategories: syncedCats,
          cutPanels: paired.cutPanels,
          scenes: paired.scenes,
        };
      }, true);

      setDetectionSummary(
        `${targetCatName}: Berhasil memotong tepat ${panels.length} kotak (${tpl.width}×${tpl.height} px) mengikuti Kotak #1.`,
      );
      await onRefreshMediaBytes(project.id);
      onNotify(
        'success',
        `${panels.length} kotak berhasil dipotong seragam!`,
        `Semua potongan mengikuti posisi & ukuran Kotak #1 (${tpl.width}×${tpl.height} px).`,
      );
    } catch (err) {
      onNotify('error', 'Gagal memotong kolase', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingAuto(false);
      setProcessingLabel(null);
    }
  };

  const handleAutoDetectTemplateForActive = async () => {
    const targetBlobId = activeCategory?.collageBlobId ?? project.collageBlobId;
    if (!targetBlobId) {
      onNotify('warning', 'Pilih gambar kolase terlebih dahulu');
      return;
    }

    setProcessingAuto(true);
    setProcessingLabel('Mendeteksi garis & jumlah foto otomatis...');
    try {
      const rec = await getMediaBlobFromDb(targetBlobId);
      if (!rec) throw new Error('File kolase tidak ditemukan di penyimpanan lokal.');
      const dims = await probeImageDimensions(rec.blob);
      const detected = await detectCollagePanelsFromBlob(rec.blob, sensitivity, detectOptions);
      const inferred = inferTemplateFromDetectedRects(detected.rects, dims.width, dims.height);
      setTemplateState(inferred);
      const label = activeCategory?.name ?? 'Foto';
      setDetectionSummary(
        `${label}: Terdeteksi otomatis ${inferred.maxBoxes} foto (${inferred.rows} baris × ${inferred.cols} kolom) dari garis kolase.`,
      );
      onNotify(
        'success',
        `Terdeteksi otomatis ${inferred.maxBoxes} foto!`,
        `Susunan ${inferred.rows} baris × ${inferred.cols} kolom siap dipotong.`,
      );
    } catch (err) {
      onNotify('error', 'Gagal mendeteksi garis kolase', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingAuto(false);
      setProcessingLabel(null);
    }
  };

  const handleApplyTemplateToAllCategories = async (tpl: CollageTemplateState) => {
    const validCats = categories.filter((c) => Boolean(c.collageBlobId));
    if (validCats.length === 0) {
      onNotify('warning', 'Belum ada foto kolase yang siap dipotong');
      return;
    }

    setProcessingAuto(true);
    try {
      let allPanelsAccum: CutPanelItem[] = [...project.cutPanels];
      let totalCropped = 0;

      for (let i = 0; i < validCats.length; i += 1) {
        const cat = validCats[i];
        setProcessingLabel(`Memotong foto ${i + 1}/${validCats.length}...`);
        const rec = await getMediaBlobFromDb(cat.collageBlobId!);
        if (!rec) continue;
        const dims = await probeImageDimensions(rec.blob);
        const replicated = replicateTemplateBoxAcrossGrid(dims.width, dims.height, tpl).map((r) => ({
          id: `tpl_${r.row}_${r.col}_${r.index}`,
          ...r,
        }));

        const { panels, blobs } = await cropCollageByRects(project.id, rec.blob, replicated, {
          categoryId: cat.id,
          categoryName: cat.name,
          startOrder: 0,
          outputTarget: lockOutputSize ? outputTarget : null,
        });
        for (const b of blobs) {
          await saveMediaBlobToDb(b);
        }

        allPanelsAccum = mergePanelsForCategory(allPanelsAccum, cat.id, panels, true);
        totalCropped += panels.length;
      }

      onUpdateProject((prev) => {
        const syncedCats = (prev.collageCategories ?? []).map((c) => ({
          ...c,
          panelCount: allPanelsAccum.filter((p) => p.categoryId === c.id).length,
        }));
        const paired = buildPairedState(
          { ...prev, cutPanels: allPanelsAccum },
          allPanelsAccum,
          false,
        );
        return {
          ...prev,
          collageCropMode: 'grid',
          collageTargetCount: tpl.maxBoxes,
          collageGrid: {
            ...prev.collageGrid,
            rows: tpl.rows,
            cols: tpl.cols,
            outerMarginX: tpl.x,
            outerMarginY: tpl.y,
            gapX: tpl.gapX,
            gapY: tpl.gapY,
          },
          collageCategories: syncedCats,
          cutPanels: paired.cutPanels,
          scenes: paired.scenes,
        };
      }, true);

      setActiveCategoryId('all');
      setDetectionSummary(
        `Selesai! Pola Kotak #1 diterapkan ke ${validCats.length} foto (${totalCropped} potongan total).`,
      );
      await onRefreshMediaBytes(project.id);
      onNotify(
        'success',
        `${totalCropped} potongan dari ${validCats.length} foto berhasil dibuat!`,
        'Semua foto mengikuti posisi & ukuran Kotak #1 yang sama.',
      );
    } catch (err) {
      onNotify('error', 'Gagal menerapkan pola ke semua foto', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingAuto(false);
      setProcessingLabel(null);
    }
  };

  const handleRecropActiveCategory = async (
    modeOverride?: CollageCropMode,
    countOverride?: number,
    sensOverride?: number,
    useCurrentRects = false,
  ) => {
    const targetBlobId = activeCategory?.collageBlobId ?? project.collageBlobId;
    if (!targetBlobId) {
      onNotify('warning', 'Pilih gambar kolase terlebih dahulu');
      return;
    }

    setProcessingAuto(true);
    setProcessingLabel('Memotong ulang dengan presisi...');
    try {
      const rec = await getMediaBlobFromDb(targetBlobId);
      if (!rec) throw new Error('File kolase tidak ditemukan di penyimpanan lokal.');
      const dims = await probeImageDimensions(rec.blob);
      const targetCatId =
        activeCategory?.id ??
        categories[categories.length - 1]?.id ??
        createId('cat');
      const targetCatName =
        activeCategory?.name ??
        categories[categories.length - 1]?.name ??
        'Foto 1';

      if (useCurrentRects) {
        if (activeRects.length === 0) return;
        const { panels, blobs } = await cropCollageByRects(project.id, rec.blob, activeRects, {
          categoryId: targetCatId,
          categoryName: targetCatName,
          startOrder: 0,
          outputTarget: lockOutputSize ? outputTarget : null,
        });
        for (const b of blobs) {
          await saveMediaBlobToDb(b);
        }

        onUpdateProject((prev) => {
          const existingCats = prev.collageCategories ?? [];
          const hasCat = existingCats.some((c) => c.id === targetCatId);
          const nextCutPanels = mergePanelsForCategory(
            prev.cutPanels,
            targetCatId,
            panels,
            appendMode,
          );
          const baseCats = hasCat
            ? existingCats
            : [
                ...existingCats,
                {
                  id: targetCatId,
                  name: targetCatName,
                  collageBlobId: targetBlobId,
                  collageFileName: rec.name,
                  collageWidth: dims.width,
                  collageHeight: dims.height,
                  panelCount: panels.length,
                  createdAt: Date.now(),
                },
              ];
          const syncedCats = baseCats.map((c) => ({
            ...c,
            panelCount: nextCutPanels.filter((p) => p.categoryId === c.id).length,
          }));
          const paired = buildPairedState(
            { ...prev, cutPanels: nextCutPanels },
            nextCutPanels,
            false,
          );
          return {
            ...prev,
            collageCutRects: activeRects,
            collageCategories: syncedCats,
            cutPanels: paired.cutPanels,
            scenes: paired.scenes,
          };
        }, true);

        setDetectionSummary(
          `${targetCatName}: ${panels.length} kotak berhasil dipotong ulang sesuai garis presisi.`,
        );
        onNotify('success', `${panels.length} panel berhasil diperbarui!`);
      } else {
        const res = await processSingleCollageBlob(
          rec.blob,
          rec.name,
          dims,
          targetCatId,
          targetCatName,
          modeOverride,
          countOverride,
          sensOverride,
          appendMode,
        );
        setSelectedRectId(res.rects[0]?.id ?? null);
        setDetectionSummary(res.summary);
        onNotify('success', `${res.panelCount} panel berhasil dipotong ulang!`);
      }

      await onRefreshMediaBytes(project.id);
    } catch (err) {
      onNotify('error', 'Gagal memotong ulang kolase', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingAuto(false);
      setProcessingLabel(null);
    }
  };

  const handleRemovePhoto = (categoryId: string) => {
    onUpdateProject((prev) => {
      const removedBlobIds = new Set(
        prev.cutPanels.filter((p) => p.categoryId === categoryId).map((p) => p.blobId),
      );
      const nextPanels = prev.cutPanels
        .filter((p) => p.categoryId !== categoryId)
        .map((p, idx) => ({ ...p, order: idx }));
      const nextCats = (prev.collageCategories ?? []).filter((c) => c.id !== categoryId);
      const nextScenes = prev.scenes.map((sc) =>
        sc.imageBlobId && removedBlobIds.has(sc.imageBlobId)
          ? { ...sc, imageBlobId: null, imageName: null }
          : sc,
      );
      const nextPrimary =
        prev.collageBlobId &&
        prev.collageCategories?.find((c) => c.id === categoryId)?.collageBlobId === prev.collageBlobId
          ? nextCats[0] ?? null
          : null;
      return {
        ...prev,
        ...(nextPrimary !== null
          ? {
              collageBlobId: nextPrimary.collageBlobId,
              collageFileName: nextPrimary.collageFileName,
              collageWidth: nextPrimary.collageWidth,
              collageHeight: nextPrimary.collageHeight,
            }
          : nextCats.length === 0
            ? {
                collageBlobId: null,
                collageFileName: null,
                collageWidth: null,
                collageHeight: null,
                collageCutRects: [],
              }
            : {}),
        collageCategories: nextCats,
        cutPanels: nextPanels,
        scenes: nextScenes,
      };
    }, true);
    if (activeCategoryId === categoryId) setActiveCategoryId('all');
    onNotify('info', 'Foto kolase dihapus');
  };

  const handleSplitSelectedRect = (rectId: string, direction: 'vertical' | 'horizontal') => {
    onUpdateProject((prev) => {
      const list = [...(prev.collageCutRects && prev.collageCutRects.length > 0 ? prev.collageCutRects : activeRects)];
      const idx = list.findIndex((r) => r.id === rectId);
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
        collageCutRects: next.map((r, i) => ({ ...r, index: i })),
      };
    }, true);
    onNotify('success', direction === 'vertical' ? 'Panel dibagi kiri-kanan' : 'Panel dibagi atas-bawah');
  };

  const handleDeleteSelectedRect = (rectId: string) => {
    if (activeRects.length <= 1) return;
    onUpdateProject((prev) => {
      const base = prev.collageCutRects && prev.collageCutRects.length > 0 ? prev.collageCutRects : activeRects;
      return {
        ...prev,
        collageCutRects: base.filter((r) => r.id !== rectId).map((r, i) => ({ ...r, index: i })),
      };
    }, true);
    setSelectedRectId(null);
  };

  const handleAddExtraRect = () => {
    if (!editorWidth || !editorHeight) return;
    const w = Math.round(editorWidth * 0.3);
    const h = Math.round(editorHeight * 0.3);
    const newRect: CollageCutRect = {
      id: createId('rect'),
      index: activeRects.length,
      row: 0,
      col: 0,
      x: Math.round((editorWidth - w) / 2),
      y: Math.round((editorHeight - h) / 2),
      width: w,
      height: h,
    };
    onUpdateProject((prev) => {
      const base = prev.collageCutRects && prev.collageCutRects.length > 0 ? prev.collageCutRects : activeRects;
      return { ...prev, collageCutRects: [...base, newRect] };
    }, true);
    setSelectedRectId(newRect.id);
  };

  const handleMovePanel = (panelId: string, dir: -1 | 1) => {
    onUpdateProject((prev) => {
      const list = [...prev.cutPanels];
      const from = list.findIndex((p) => p.id === panelId);
      const to = from + dir;
      if (from < 0 || to < 0 || to >= list.length) return prev;
      const [item] = list.splice(from, 1);
      list.splice(to, 0, item);
      return { ...prev, cutPanels: list.map((p, idx) => ({ ...p, order: idx })) };
    }, true);
  };

  const handleRemovePanelItem = (panelId: string) => {
    onUpdateProject((prev) => {
      const removed = prev.cutPanels.find((p) => p.id === panelId);
      const nextPanels = prev.cutPanels
        .filter((p) => p.id !== panelId)
        .map((p, i) => ({ ...p, order: i }));
      const nextCats = (prev.collageCategories ?? []).map((c) => ({
        ...c,
        panelCount: nextPanels.filter((p) => p.categoryId === c.id).length,
      }));
      const nextScenes = removed
        ? prev.scenes.map((sc) =>
            sc.imageBlobId === removed.blobId ? { ...sc, imageBlobId: null, imageName: null } : sc,
          )
        : prev.scenes;
      return { ...prev, cutPanels: nextPanels, collageCategories: nextCats, scenes: nextScenes };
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
                imageName: 'Panel Kolase',
                imageScale: 1,
                imageOffsetX: 0,
                imageOffsetY: 0,
                imageFit: 'contain' as const,
                motionType: sc.motionType || 'auto',
              }
            : sc,
        ),
      }),
      true,
    );
    onNotify('success', 'Panel dipasangkan ke adegan');
  };

  const handleSyncPanelsToScenes = (panelsToPair: CutPanelItem[], expandToAll: boolean) => {
    if (panelsToPair.length === 0) {
      onNotify('warning', 'Belum ada panel untuk dipasangkan');
      return;
    }
    onUpdateProject((prev) => {
      const paired = buildPairedState(prev, panelsToPair, expandToAll);
      return { ...prev, cutPanels: paired.cutPanels, scenes: paired.scenes };
    }, true);
    onNotify('success', `${panelsToPair.length} panel dipasangkan ke adegan!`);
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
            <h1 className="card-title">Kolase Pintar</h1>
          </div>
          {(project.cutPanels.length > 0 || categories.length > 0) && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                onUpdateProject(
                  (prev) => ({
                    ...prev,
                    collageBlobId: null,
                    collageFileName: null,
                    collageWidth: null,
                    collageHeight: null,
                    collageCutRects: [],
                    collageCategories: [],
                    cutPanels: [],
                  }),
                  true,
                );
                setActiveCategoryId('all');
                setDetectionSummary(null);
              }}
            >
              <Trash2 size={14} />
              <span>
                Hapus Semua ({project.cutPanels.length > 0 ? project.cutPanels.length : categories.length})
              </span>
            </button>
          )}
        </div>

        {/* Mode Pemotongan: Kotak Acuan (1 -> Semua) | Otomatis | Manual Grid */}
        <div className="scene-card-item selected" style={{ gap: 12, marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>Pilih Cara Memotong Kolase</div>

          <div className="grid-3" style={{ gap: 8 }}>
            <button
              type="button"
              className={`btn ${editorMode === 'template' ? 'btn-primary' : 'btn-ghost'}`}
              style={{
                border:
                  editorMode === 'template'
                    ? '1px solid rgba(52, 211, 153, 0.65)'
                    : '1px solid var(--border-subtle)',
              }}
              aria-pressed={editorMode === 'template'}
              onClick={() => {
                setEditorMode('template');
                onUpdateProject((prev) => ({ ...prev, collageCropMode: 'grid' }), true);
              }}
            >
              <SquareDashedMousePointer size={16} />
              <span>Kotak Acuan (1 → Semua)</span>
            </button>

            <button
              type="button"
              className={`btn ${editorMode === 'auto' ? 'btn-primary' : 'btn-ghost'}`}
              style={{
                border:
                  editorMode === 'auto'
                    ? '1px solid rgba(52, 211, 153, 0.55)'
                    : '1px solid var(--border-subtle)',
              }}
              aria-pressed={editorMode === 'auto'}
              onClick={() => {
                setEditorMode('auto');
                onUpdateProject((prev) => ({ ...prev, collageCropMode: 'auto' }), true);
              }}
            >
              <Sparkles size={16} />
              <span>Otomatis (Kunci Garis)</span>
            </button>

            <button
              type="button"
              className={`btn ${editorMode === 'grid' ? 'btn-cyan' : 'btn-ghost'}`}
              style={{
                border:
                  editorMode === 'grid'
                    ? '1px solid rgba(34, 211, 238, 0.55)'
                    : '1px solid var(--border-subtle)',
              }}
              aria-pressed={editorMode === 'grid'}
              onClick={() => {
                setEditorMode('grid');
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
              <span>Manual Grid</span>
            </button>
          </div>

          {editorMode === 'template' ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              Unggah gambar kolase → garis &amp; jumlah foto{' '}
              <strong style={{ color: '#6ee7b7' }}>terdeteksi otomatis</strong> → atur{' '}
              <strong style={{ color: '#fbbf24' }}>kotak kuning (#1)</strong> bila perlu (jumlah foto ikut menyesuaikan sendiri) → tekan{' '}
              <strong style={{ color: '#34d399' }}>Lakukan untuk Semua</strong>!
            </div>
          ) : editorMode === 'auto' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field-group" style={{ gap: 6 }}>
                <div className="field-label">
                  <span>Warna Garis Pembatas Kolase</span>
                  <strong style={{ color: '#34d399' }}>
                    {BORDER_MODE_OPTIONS.find((o) => o.id === borderColorMode)?.label}
                  </strong>
                </div>
                <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                  {BORDER_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`scene-chip ${borderColorMode === opt.id ? 'active' : ''}`}
                      style={{ minHeight: 34, padding: '4px 12px', fontSize: '0.8rem' }}
                      onClick={() =>
                        onUpdateProject(
                          (prev) => ({
                            ...prev,
                            collageBorderColorMode: opt.id,
                            collageStrictBorderOnly: opt.id === 'auto' ? false : true,
                          }),
                          true,
                        )
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                  {borderColorMode === 'custom' && (
                    <input
                      type="color"
                      aria-label="Pilih warna garis pembatas"
                      value={borderHex}
                      onChange={(e) =>
                        onUpdateProject((prev) => ({ ...prev, collageBorderHex: e.target.value }))
                      }
                      style={{ width: 40, height: 34, borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'transparent', cursor: 'pointer' }}
                    />
                  )}
                </div>
              </div>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={strictBorderOnly}
                  onChange={(e) =>
                    onUpdateProject((prev) => ({ ...prev, collageStrictBorderOnly: e.target.checked }), true)
                  }
                />
                <span>Hanya potong tepat di garis (abaikan garis dalam gambar)</span>
              </label>

              <div className="grid-2" style={{ gap: 10 }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="auto-sens-main">
                    <span>Sensitivitas Garis</span>
                    <strong>{sensitivity}%</strong>
                  </label>
                  <input
                    id="auto-sens-main"
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    className="range-control"
                    value={sensitivity}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({ ...prev, collageSensitivity: Number(e.target.value) }))
                    }
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="auto-inset-main">
                    <span>Potong ke Dalam (Buang Sisa Garis)</span>
                    <strong>{insetPx} px</strong>
                  </label>
                  <input
                    id="auto-inset-main"
                    type="range"
                    min={0}
                    max={16}
                    step={1}
                    className="range-control"
                    value={insetPx}
                    onChange={(e) =>
                      onUpdateProject((prev) => ({
                        ...prev,
                        collageInsetPx: Number(e.target.value),
                        collageGrid: { ...prev.collageGrid, insetPx: Number(e.target.value) },
                      }))
                    }
                  />
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Rasio / Ukuran Kotak Target */}
              <div className="field-group" style={{ gap: 6 }}>
                <div className="field-label">
                  <span>Rasio / Ukuran Kotak Target</span>
                  <strong style={{ color: '#67e8f9' }}>
                    {targetCellRatio === 'custom'
                      ? `${targetCellWidth}×${targetCellHeight}`
                      : RATIO_PRESET_OPTIONS.find((o) => o.id === targetCellRatio)?.label}
                  </strong>
                </div>
                <div className="row-wrap" style={{ gap: 6 }}>
                  {RATIO_PRESET_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`scene-chip ${targetCellRatio === opt.id ? 'active' : ''}`}
                      style={{ minHeight: 34, padding: '4px 10px', fontSize: '0.78rem' }}
                      onClick={() =>
                        ensureGridConfigUpdate({
                          targetCellRatio: opt.id,
                          lockOutputSize: opt.id === '640x450' ? true : lockOutputSize,
                        })
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {targetCellRatio === 'custom' && (
                <div className="grid-2" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="custom-cell-w">Lebar Target (px)</label>
                    <input
                      id="custom-cell-w"
                      type="number"
                      min={32}
                      max={4096}
                      className="input-control"
                      value={targetCellWidth}
                      onChange={(e) =>
                        ensureGridConfigUpdate({
                          targetCellWidth: Math.max(32, Math.min(4096, Number(e.target.value) || 640)),
                        })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="custom-cell-h">Tinggi Target (px)</label>
                    <input
                      id="custom-cell-h"
                      type="number"
                      min={32}
                      max={4096}
                      className="input-control"
                      value={targetCellHeight}
                      onChange={(e) =>
                        ensureGridConfigUpdate({
                          targetCellHeight: Math.max(32, Math.min(4096, Number(e.target.value) || 450)),
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {targetCellRatio !== 'auto' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={lockOutputSize}
                    onChange={(e) => ensureGridConfigUpdate({ lockOutputSize: e.target.checked }, false)}
                  />
                  <span>
                    Kunci ukuran hasil output{' '}
                    {outputTarget ? `(${outputTarget.width}×${outputTarget.height} px)` : '(mis. 640×450 / 1280×720)'}
                  </span>
                </label>
              )}

              {/* Jumlah Potongan (1-100) */}
              <div className="field-group" style={{ gap: 6 }}>
                <label className="field-label" htmlFor="collage-manual-count" style={{ fontSize: '0.84rem' }}>
                  <span>Jumlah Potongan Kolase (1–100)</span>
                  <strong style={{ color: '#67e8f9' }}>{parsedManualCount} kotak</strong>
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
                    placeholder="Contoh: 10 atau 30"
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
                          collageCutRects: [],
                        }));
                      }
                    }}
                  />

                  <button
                    type="button"
                    className="btn btn-cyan"
                    disabled={!editorBlobId || processingAuto}
                    onClick={() => void handleRecropActiveCategory('grid', parsedManualCount)}
                  >
                    <Scissors size={16} />
                    <span>Potong {parsedManualCount}</span>
                  </button>
                </div>
              </div>

              <div className="row-wrap" style={{ gap: 6 }}>
                {[4, 6, 9, 10, 12, 16, 20, 25, 30].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`scene-chip ${parsedManualCount === preset ? 'active' : ''}`}
                    style={{ minHeight: 34, padding: '4px 11px', fontSize: '0.78rem' }}
                    onClick={() => {
                      setManualCountDraft(String(preset));
                      onUpdateProject(
                        (prev) => ({
                          ...prev,
                          collageCropMode: 'grid',
                          collageTargetCount: preset,
                          collageCutRects: [],
                        }),
                        true,
                      );
                      if (editorBlobId) {
                        void handleRecropActiveCategory('grid', preset);
                      }
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {manualLayout.exactGrid
                  ? `Susunan presisi: ${manualLayout.rows} baris × ${manualLayout.cols} kolom = ${parsedManualCount} kotak.`
                  : `Susunan merata: ${parsedManualCount} kotak dalam ${manualLayout.rows} baris.`}
              </div>
            </div>
          )}
        </div>

        {/* Tombol Unggah Multi-File & Pasangkan */}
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
                ? processingLabel || 'Memotong Kolase...'
                : appendMode
                  ? 'Pilih Kolase (Bisa Banyak File Sekaligus)'
                  : 'Pilih Kolase Baru dari Galeri'}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-cyan btn-lg"
            disabled={project.cutPanels.length === 0 || processingAuto}
            onClick={() => handleSyncPanelsToScenes(project.cutPanels, true)}
          >
            <Link2 size={18} />
            <span>
              Pasangkan Semua ({project.cutPanels.length}) ke Adegan
            </span>
          </button>
        </div>

        <input
          ref={uploadCollageRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={handleUploadCollageFiles}
        />

        {(activeCategory?.collageFileName || project.collageFileName || detectionSummary) && (
          <div className="row-wrap" style={{ marginTop: 12, alignItems: 'center' }}>
            {(activeCategory?.collageFileName ?? project.collageFileName) && (
              <span className="badge badge-cyan">
                {activeCategory?.collageFileName ?? project.collageFileName}
              </span>
            )}
            {editorWidth > 0 && editorHeight > 0 && (
              <span className="badge">
                {editorWidth}×{editorHeight} px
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

      {/* Pratinjau Langsung Kotak Acuan (1 -> Semua): selalu tampil otomatis begitu gambar diunggah! */}
      {editorMode === 'template' && editorBlobId && editorWidth > 0 && editorHeight > 0 && (
        <section className="studio-card">
          <div className="studio-card-header">
            <div>
              <h2 className="card-title">
                <SquareDashedMousePointer size={18} style={{ color: '#fbbf24' }} />
                <span>Pratinjau &amp; Atur Kotak Acuan</span>
              </h2>
            </div>
          </div>

          {/* Pilihan foto sederhana hanya muncul jika mengunggah lebih dari 1 foto */}
          {categories.length > 1 && (
            <div className="row-wrap" style={{ gap: 6, marginBottom: 12, alignItems: 'center' }}>
              {categories.map((cat, idx) => {
                const isSelected = activeCategory ? activeCategory.id === cat.id : idx === 0;
                const count = categoryPanelCounts[cat.id] ?? 0;
                return (
                  <div
                    key={cat.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      borderRadius: 999,
                      border: isSelected
                        ? '1px solid rgba(52, 211, 153, 0.7)'
                        : '1px solid var(--border-subtle)',
                      background: isSelected ? 'rgba(16, 185, 129, 0.16)' : 'rgba(15, 23, 32, 0.75)',
                      overflow: 'hidden',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      style={{
                        border: 'none',
                        borderRadius: 0,
                        minHeight: 36,
                        padding: '4px 10px 4px 12px',
                        color: isSelected ? '#6ee7b7' : 'var(--text-primary)',
                        fontWeight: isSelected ? 700 : 500,
                      }}
                      onClick={() => {
                        setActiveCategoryId(cat.id);
                        setSelectedRectId(null);
                      }}
                    >
                      Foto {idx + 1}
                      {count > 0 ? ` (${count})` : ''}
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus Foto ${idx + 1}`}
                      className="btn btn-sm btn-ghost"
                      style={{
                        border: 'none',
                        borderRadius: 0,
                        minHeight: 36,
                        minWidth: 32,
                        padding: '4px 8px 4px 2px',
                        color: 'var(--text-secondary)',
                      }}
                      onClick={() => handleRemovePhoto(cat.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <CollageTemplateEditor
            imageUrl={collageBlobState.url}
            imageWidth={editorWidth}
            imageHeight={editorHeight}
            categoryLabel={
              categories.length > 1
                ? `Foto ${Math.max(1, categories.findIndex((c) => c.id === (activeCategory?.id ?? categories[0]?.id)) + 1)}`
                : null
            }
            categoriesCount={categories.filter((c) => Boolean(c.collageBlobId)).length}
            template={templateState}
            processing={processingAuto}
            onChangeTemplate={setTemplateState}
            onApplyAll={(rects, tpl) => void handleApplyTemplateToActive(rects, tpl)}
            onApplyAllCategories={(tpl) => void handleApplyTemplateToAllCategories(tpl)}
            onAutoDetect={() => void handleAutoDetectTemplateForActive()}
          />
        </section>
      )}

      {/* Hasil Potongan Panel */}
      {visiblePanels.length > 0 && (
        <section className="studio-card">
          <div className="studio-card-header">
            <div>
              <h2 className="card-title">
                Galeri Hasil Potongan ({visiblePanels.length})
              </h2>
            </div>
            <div className="row-wrap">
              <button
                type="button"
                className="btn btn-sm"
                disabled={!editorBlobId || processingAuto}
                onClick={() =>
                  cropMode === 'grid'
                    ? void handleRecropActiveCategory('grid', parsedManualCount)
                    : void handleRecropActiveCategory('auto', undefined, sensitivity)
                }
              >
                {cropMode === 'grid' ? <Scissors size={14} /> : <Sparkles size={14} />}
                <span>
                  {cropMode === 'grid' ? `Potong Ulang (${parsedManualCount})` : 'Deteksi & Potong Ulang'}
                </span>
              </button>
            </div>
          </div>

          <div className="grid-3">
            {visiblePanels.map((panel, idx) => (
              <PanelThumbnail
                key={panel.id}
                panel={panel}
                index={idx}
                total={visiblePanels.length}
                scenes={project.scenes}
                onMove={handleMovePanel}
                onAssignScene={handleAssignPanelToScene}
                onRemovePanel={handleRemovePanelItem}
                onOpenLineEditor={(p, panelIdx) => {
                  if (p.categoryId && activeCategoryId !== p.categoryId) {
                    setActiveCategoryId(p.categoryId);
                  }
                  const targetRect = activeRects[panelIdx];
                  if (targetRect) setSelectedRectId(targetRect.id);
                  setShowLineAdjuster(true);
                }}
              />
            ))}
          </div>
        </section>
      )}

      {/* Editor Garis Presisi (Berfungsi di Mode Otomatis & Manual!) */}
      {editorBlobId && (
        <section className="studio-card">
          <button
            type="button"
            className="btn btn-ghost"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => setShowLineAdjuster((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <SlidersHorizontal size={17} />
              <span>Editor Garis Presisi, Margin &amp; Geser 1 px (Otomatis &amp; Manual)</span>
            </span>
            {showLineAdjuster ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>

          {showLineAdjuster && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Kontrol Margin / Jarak / Inset Independen X & Y */}
              <div className="scene-card-item" style={{ gap: 10 }}>
                <div className="grid-3" style={{ gap: 10 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="grid-rows">Baris</label>
                    <input
                      id="grid-rows"
                      type="number"
                      min={1}
                      max={20}
                      className="input-control"
                      value={project.collageGrid.rows}
                      onChange={(e) => {
                        const rows = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                        onUpdateProject((prev) => ({
                          ...prev,
                          collageTargetCount: undefined,
                          collageCutRects: [],
                          collageGrid: { ...prev.collageGrid, rows },
                        }));
                      }}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="grid-cols">Kolom</label>
                    <input
                      id="grid-cols"
                      type="number"
                      min={1}
                      max={20}
                      className="input-control"
                      value={project.collageGrid.cols}
                      onChange={(e) => {
                        const cols = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                        onUpdateProject((prev) => ({
                          ...prev,
                          collageTargetCount: undefined,
                          collageCutRects: [],
                          collageGrid: { ...prev.collageGrid, cols },
                        }));
                      }}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">Inset Trim ({insetPx} px)</label>
                    <input
                      type="range"
                      min={0}
                      max={20}
                      step={1}
                      className="range-control"
                      value={insetPx}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateProject((prev) => ({
                          ...prev,
                          collageInsetPx: v,
                          collageCutRects: [],
                          collageGrid: { ...prev.collageGrid, insetPx: v },
                        }));
                      }}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">Margin Kiri/Kanan ({marginX} px)</label>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      className="range-control"
                      value={marginX}
                      onChange={(e) =>
                        ensureGridConfigUpdate({ outerMarginX: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">Margin Atas/Bawah ({marginY} px)</label>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      className="range-control"
                      value={marginY}
                      onChange={(e) =>
                        ensureGridConfigUpdate({ outerMarginY: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">Jarak Kolom ({gapX} px)</label>
                    <input
                      type="range"
                      min={0}
                      max={120}
                      step={1}
                      className="range-control"
                      value={gapX}
                      onChange={(e) =>
                        ensureGridConfigUpdate({ gapX: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">Jarak Baris ({gapY} px)</label>
                    <input
                      type="range"
                      min={0}
                      max={120}
                      step={1}
                      className="range-control"
                      value={gapY}
                      onChange={(e) =>
                        ensureGridConfigUpdate({ gapY: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
              </div>

              <CollageLineEditor
                imageUrl={collageBlobState.url}
                imageWidth={editorWidth}
                imageHeight={editorHeight}
                rects={activeRects}
                selectedRectId={selectedRectId}
                syncAdjacentLines={syncAdjacentLines}
                processing={processingAuto}
                categoryLabel={activeCategory?.name ?? null}
                onSelectRect={setSelectedRectId}
                onToggleSyncAdjacent={setSyncAdjacentLines}
                onChangeRects={(nextRects, immediate) =>
                  onUpdateProject((prev) => ({ ...prev, collageCutRects: nextRects }), immediate)
                }
                onSplitRect={handleSplitSelectedRect}
                onDeleteRect={handleDeleteSelectedRect}
                onAddRect={handleAddExtraRect}
                onRecrop={() => void handleRecropActiveCategory(undefined, undefined, undefined, true)}
              />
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
