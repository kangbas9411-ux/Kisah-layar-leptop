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
  resolveCellOutputDimensions,
  resolveCellTargetAspect,
} from '../utils/collageMath';
import { createId, formatBytes } from '../utils/format';
import { createDefaultSceneMotionFields } from '../utils/motionMath';
import {
  CollageCategoriesBar,
  getNextCategoryName,
} from '../components/CollageCategoriesBar';
import { CollageLineEditor } from '../components/CollageLineEditor';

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
          {panel.categoryName && (
            <span className="badge badge-cyan" style={{ fontSize: '0.68rem' }}>
              {panel.categoryName}
            </span>
          )}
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
  const hasOnlyEmptyPlaceholder =
    prev.scenes.length === 1 &&
    !prev.scenes[0].narrationText.trim() &&
    !prev.scenes[0].subtitleText.trim();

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
    const prefix = panel.categoryName ? `${panel.categoryName} • ` : '';
    return {
      ...sc,
      order: idx,
      imageBlobId: panel.blobId,
      imageName: `${prefix}Panel #${idx + 1}`,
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
  const [appendMode, setAppendMode] = useState(true);
  const [manualTargetSceneId, setManualTargetSceneId] = useState<string>('');
  const [processingAuto, setProcessingAuto] = useState(false);
  const [processingLabel, setProcessingLabel] = useState<string | null>(null);
  const [selectedRectId, setSelectedRectId] = useState<string | null>(null);
  const [syncAdjacentLines, setSyncAdjacentLines] = useState(true);
  const [showLineAdjuster, setShowLineAdjuster] = useState(false);
  const [detectionSummary, setDetectionSummary] = useState<string | null>(null);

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

  const categoryPanelCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of project.cutPanels) {
      if (p.categoryId) {
        map[p.categoryId] = (map[p.categoryId] ?? 0) + 1;
      }
    }
    return map;
  }, [project.cutPanels]);

  const visiblePanels = useMemo(() => {
    if (activeCategoryId === 'all') return project.cutPanels;
    return project.cutPanels.filter((p) => p.categoryId === activeCategoryId);
  }, [activeCategoryId, project.cutPanels]);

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

        const paired = !shouldAppend
          ? buildPairedState({ ...prev, cutPanels: nextCutPanels }, nextCutPanels, nextCutPanels.length > 1)
          : { scenes: prev.scenes, cutPanels: nextCutPanels };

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

        let catId: string;
        let catName: string;

        if (fileList.length === 1 && activeCategory && appendMode) {
          catId = activeCategory.id;
          catName = activeCategory.name;
        } else {
          catId = createId('cat');
          catName = getNextCategoryName(workingCats);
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
        }

        const res = await processSingleCollageBlob(
          file,
          file.name,
          dims,
          catId,
          catName,
          cropMode,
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
          ? `Selesai: ${fileList.length} kategori kolase berhasil dipotong (${totalAddedPanels} panel total masuk ke galeri).`
          : lastSummary,
      );
      await onRefreshMediaBytes(project.id);

      onNotify(
        'success',
        fileList.length > 1
          ? `${fileList.length} kategori kolase (${totalAddedPanels} panel) ditambahkan!`
          : `${totalAddedPanels} panel presisi berhasil dipotong!`,
        appendMode
          ? 'Semua kategori tersimpan rapi dalam satu galeri tanpa saling menimpa.'
          : 'Galeri panel telah diperbarui.',
      );
    } catch (err) {
      onNotify('error', 'Gagal memproses kolase', err instanceof Error ? err.message : undefined);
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
        'Kategori A';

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
          return {
            ...prev,
            collageCutRects: activeRects,
            collageCategories: syncedCats,
            cutPanels: nextCutPanels,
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

  const handleAddCategory = (name: string) => {
    const newCat: CollageCategoryItem = {
      id: createId('cat'),
      name,
      collageBlobId: null,
      collageFileName: null,
      collageWidth: null,
      collageHeight: null,
      panelCount: 0,
      createdAt: Date.now(),
    };
    onUpdateProject(
      (prev) => ({
        ...prev,
        collageCategories: [...(prev.collageCategories ?? []), newCat],
      }),
      true,
    );
    setActiveCategoryId(newCat.id);
    onNotify('success', `Kategori "${name}" dibuat`, 'Pilih gambar kolase untuk mengisi kategori ini.');
  };

  const handleRenameCategory = (categoryId: string, nextName: string) => {
    onUpdateProject(
      (prev) => ({
        ...prev,
        collageCategories: (prev.collageCategories ?? []).map((c) =>
          c.id === categoryId ? { ...c, name: nextName } : c,
        ),
        cutPanels: prev.cutPanels.map((p) =>
          p.categoryId === categoryId ? { ...p, categoryName: nextName } : p,
        ),
      }),
      true,
    );
    onNotify('success', `Nama kategori diubah ke "${nextName}"`);
  };

  const handleDeleteCategory = (categoryId: string) => {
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
      return {
        ...prev,
        collageCategories: nextCats,
        cutPanels: nextPanels,
        scenes: nextScenes,
      };
    }, true);
    if (activeCategoryId === categoryId) setActiveCategoryId('all');
    onNotify('info', 'Kategori dihapus', 'Panel pada kategori lain tetap aman.');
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
            ? { ...sc, imageBlobId: blobId, imageName: 'Panel Kolase', motionType: sc.motionType || 'auto' }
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
            <h1 className="card-title">Kolase Pintar (Presisi Garis &amp; Multi-Kategori)</h1>
          </div>
          {project.cutPanels.length > 0 && (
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
              <span>Hapus Semua ({project.cutPanels.length})</span>
            </button>
          )}
        </div>

        {/* Multi-Kategori Kolase Bar */}
        <CollageCategoriesBar
          categories={categories}
          activeCategoryId={activeCategoryId}
          totalPanelsCount={project.cutPanels.length}
          categoryPanelCounts={categoryPanelCounts}
          appendMode={appendMode}
          disabled={processingAuto}
          onSelectCategory={(id) => {
            setActiveCategoryId(id);
            setSelectedRectId(null);
          }}
          onToggleAppendMode={setAppendMode}
          onAddCategory={handleAddCategory}
          onRenameCategory={handleRenameCategory}
          onDeleteCategory={handleDeleteCategory}
          onPairActiveCategory={() => handleSyncPanelsToScenes(visiblePanels, true)}
          onPairAllPanels={() => handleSyncPanelsToScenes(project.cutPanels, true)}
        />

        {/* Mode Pemotongan: Otomatis vs Manual */}
        <div className="scene-card-item selected" style={{ gap: 12, marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>Pilih Cara Memotong Kolase</div>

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
              onClick={() => onUpdateProject((prev) => ({ ...prev, collageCropMode: 'auto' }), true)}
            >
              <Sparkles size={16} />
              <span>Otomatis (Kunci Garis)</span>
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
              onClick={() =>
                onUpdateProject(
                  (prev) => ({
                    ...prev,
                    collageCropMode: 'grid',
                    collageTargetCount: prev.collageTargetCount ?? parsedManualCount,
                  }),
                  true,
                )
              }
            >
              <Scissors size={16} />
              <span>Manual (Angka &amp; Rasio)</span>
            </button>
          </div>

          {cropMode === 'auto' ? (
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

      {/* Hasil Potongan Panel (Semua / Per Kategori) */}
      {visiblePanels.length > 0 && (
        <section className="studio-card">
          <div className="studio-card-header">
            <div>
              <h2 className="card-title">
                Galeri Hasil Potongan{' '}
                {activeCategory ? `${activeCategory.name} (${visiblePanels.length})` : `(${visiblePanels.length} Total)`}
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
