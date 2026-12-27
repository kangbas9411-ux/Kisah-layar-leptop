import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCheck,
  Hand,
  Layers,
  Maximize2,
  Minus,
  Move,
  Plus,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CollageCutRect } from '../types/studio';
import {
  formatAspectRatioLabel,
  replicateTemplateBoxAcrossGrid,
  suggestGridDimensionsForCount,
} from '../utils/collageMath';

export interface CollageTemplateState {
  x: number;
  y: number;
  width: number;
  height: number;
  rows: number;
  cols: number;
  gapX: number;
  gapY: number;
  maxBoxes: number;
}

interface CollageTemplateEditorProps {
  imageUrl: string | null;
  imageWidth: number;
  imageHeight: number;
  categoryLabel?: string | null;
  categoriesCount: number;
  template: CollageTemplateState;
  processing?: boolean;
  onChangeTemplate: (next: CollageTemplateState) => void;
  onApplyAll: (rects: CollageCutRect[], template: CollageTemplateState) => void;
  onApplyAllCategories?: (template: CollageTemplateState) => void;
}

type DragMode =
  | 'move'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top_left'
  | 'top_right'
  | 'bottom_left'
  | 'bottom_right'
  | 'gap'
  | 'pan';

interface ActiveDrag {
  mode: DragMode;
  startClientX: number;
  startClientY: number;
  startImgX: number;
  startImgY: number;
  orig: CollageTemplateState;
  origPanX: number;
  origPanY: number;
  gapRow: number;
  gapCol: number;
}

interface PinchState {
  startDist: number;
  startMidX: number;
  startMidY: number;
  startZoom: number;
  startPanX: number;
  startPanY: number;
  restoreTemplate: CollageTemplateState | null;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const MIN_BOX_SIZE = 20;

export const CollageTemplateEditor: React.FC<CollageTemplateEditorProps> = ({
  imageUrl,
  imageWidth,
  imageHeight,
  categoryLabel,
  categoriesCount,
  template,
  processing = false,
  onChangeTemplate,
  onApplyAll,
  onApplyAllCategories,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointersRef = useRef<Map<number, { clientX: number; clientY: number }>>(new Map());
  const dragRef = useRef<ActiveDrag | null>(null);
  const pinchRef = useRef<PinchState | null>(null);
  const imageObjRef = useRef<HTMLImageElement | null>(null);

  const [toolMode, setToolMode] = useState<'box' | 'pan'>('box');
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [activeActionLabel, setActiveActionLabel] = useState<string | null>(null);
  const [imgLoadedVersion, setImgLoadedVersion] = useState<number>(0);

  const safeW = Math.max(1, imageWidth);
  const safeH = Math.max(1, imageHeight);

  // Base fit dimensions so the full collage starts crisp & completely visible inside the viewport
  const baseDisplay = useMemo(() => {
    const availW = Math.max(240, viewportSize.w || 640);
    const maxViewportH = 520;
    const scale = Math.min(availW / safeW, maxViewportH / safeH);
    const w = Math.max(1, Math.round(safeW * scale));
    const h = Math.max(1, Math.round(safeH * scale));
    return { w, h, scale };
  }, [safeH, safeW, viewportSize.w]);

  const clampPan = useCallback(
    (nextX: number, nextY: number, nextZoom: number) => {
      const vw = viewportSize.w || baseDisplay.w;
      const vh = baseDisplay.h;
      const contentW = baseDisplay.w * nextZoom;
      const contentH = baseDisplay.h * nextZoom;

      let clampedX: number;
      if (contentW <= vw) {
        clampedX = (vw - contentW) / 2;
      } else {
        const minX = vw - contentW;
        clampedX = Math.max(minX, Math.min(0, nextX));
      }

      let clampedY: number;
      if (contentH <= vh) {
        clampedY = (vh - contentH) / 2;
      } else {
        const minY = vh - contentH;
        clampedY = Math.max(minY, Math.min(0, nextY));
      }

      return { x: clampedX, y: clampedY };
    },
    [baseDisplay.h, baseDisplay.w, viewportSize.w],
  );

  // Measure viewport dynamically for responsive mobile / foldable / laptop layout
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Re-center pan cleanly whenever image or viewport changes
  useEffect(() => {
    setPan((prev) => clampPan(prev.x, prev.y, zoom));
  }, [clampPan, zoom]);

  // Reset zoom/pan when a new collage image is loaded
  useEffect(() => {
    setZoom(1);
    setPan(clampPan(0, 0, 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl]);

  // Preload image once per imageUrl so finger drags redraw instantly at 60fps
  useEffect(() => {
    if (!imageUrl) {
      imageObjRef.current = null;
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imageObjRef.current = img;
      setImgLoadedVersion((v) => v + 1);
    };
    img.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const previewRects = useMemo(
    () => replicateTemplateBoxAcrossGrid(safeW, safeH, template),
    [safeH, safeW, template],
  );

  // Render live collage preview + amber Box #1 (with big thumb-friendly handles) + cyan copy guides
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imageObjRef.current;
    if (!canvas || !img || !imageWidth || !imageHeight) return;

    const maxInternalDim = 1400;
    const scale = Math.min(1, maxInternalDim / Math.max(img.width, img.height));
    const cw = Math.max(1, Math.round(img.width * scale));
    const ch = Math.max(1, Math.round(img.height * scale));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Normalize line widths, handle radii & fonts to screen CSS pixels so they stay crisp & thumb-sized at ANY zoom!
    const screenPxPerCanvasPx = Math.max(0.15, (baseDisplay.w * zoom) / cw);
    const inv = 1 / screenPxPerCanvasPx;

    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);

    // Subtle dark mask outside all cut boxes so active photo regions pop clearly
    ctx.save();
    ctx.fillStyle = 'rgba(3, 7, 11, 0.48)';
    ctx.fillRect(0, 0, cw, ch);
    for (const rect of previewRects) {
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

    // Draw replicated boxes (#2..#N) in crisp cyan dashed outlines
    ctx.save();
    for (let i = 1; i < previewRects.length; i += 1) {
      const r = previewRects[i];
      const rx = r.x * scale;
      const ry = r.y * scale;
      const rw = r.width * scale;
      const rh = r.height * scale;

      const isHGuide = r.row === 0 && r.col === 1;
      const isVGuide = r.row === 1 && r.col === 0;
      const isGuide = isHGuide || isVGuide;

      ctx.strokeStyle = isGuide ? '#38bdf8' : 'rgba(34, 211, 238, 0.85)';
      ctx.lineWidth = (isGuide ? 2.5 : 1.75) * inv;
      ctx.setLineDash([6 * inv, 4 * inv]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);

      // Small badge (#2, #3...)
      const badgeText = isHGuide
        ? `#${i + 1} ↔`
        : isVGuide
          ? `#${i + 1} ↕`
          : `#${i + 1}`;
      const fontSize = Math.max(10, 11 * inv);
      ctx.font = `700 ${fontSize}px Plus Jakarta Sans, system-ui, sans-serif`;
      const tw = ctx.measureText(badgeText).width + 10 * inv;
      const bh = 18 * inv;
      ctx.fillStyle = isGuide ? 'rgba(14, 116, 144, 0.92)' : 'rgba(8, 13, 18, 0.82)';
      ctx.fillRect(rx + 3 * inv, ry + 3 * inv, tw, bh);
      ctx.fillStyle = '#e0f2fe';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, rx + 3 * inv + tw / 2, ry + 3 * inv + bh / 2);
    }

    // Draw the ONE master reference box (#1) in warm amber with BIG finger-friendly grab handles
    const master = previewRects[0];
    if (master) {
      const rx = master.x * scale;
      const ry = master.y * scale;
      const rw = master.width * scale;
      const rh = master.height * scale;

      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3 * inv;
      ctx.setLineDash([]);
      ctx.strokeRect(rx, ry, rw, rh);

      // Subtle crosshair rule-of-thirds guides inside Box #1 while dragging
      if (activeActionLabel) {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
        ctx.lineWidth = 1 * inv;
        ctx.setLineDash([4 * inv, 4 * inv]);
        ctx.beginPath();
        ctx.moveTo(rx + rw / 3, ry);
        ctx.lineTo(rx + rw / 3, ry + rh);
        ctx.moveTo(rx + (2 * rw) / 3, ry);
        ctx.lineTo(rx + (2 * rw) / 3, ry + rh);
        ctx.moveTo(rx, ry + rh / 3);
        ctx.lineTo(rx + rw, ry + rh / 3);
        ctx.moveTo(rx, ry + (2 * rh) / 3);
        ctx.lineTo(rx + rw, ry + (2 * rh) / 3);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Corner circular thumb knobs (larger & super easy to grab!)
      const cornerRadius = 8.5 * inv;
      const corners: Array<[number, number]> = [
        [rx, ry],
        [rx + rw, ry],
        [rx, ry + rh],
        [rx + rw, ry + rh],
      ];
      for (const [hx, hy] of corners) {
        ctx.beginPath();
        ctx.arc(hx, hy, cornerRadius, 0, Math.PI * 2);
        ctx.fillStyle = '#fbbf24';
        ctx.fill();
        ctx.lineWidth = 2.2 * inv;
        ctx.strokeStyle = '#080c12';
        ctx.stroke();
      }

      // Edge midpoint pill bars (horizontal on top/bottom, vertical on left/right)
      ctx.fillStyle = '#fef3c7';
      ctx.strokeStyle = '#080c12';
      ctx.lineWidth = 1.6 * inv;
      const pillLong = 20 * inv;
      const pillShort = 6.5 * inv;
      const drawPill = (cx: number, cy: number, horizontal: boolean) => {
        const w = horizontal ? pillLong : pillShort;
        const h = horizontal ? pillShort : pillLong;
        ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
        ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
      };
      drawPill(rx + rw / 2, ry, true);
      drawPill(rx + rw / 2, ry + rh, true);
      drawPill(rx, ry + rh / 2, false);
      drawPill(rx + rw, ry + rh / 2, false);

      // Center move dot hint when idle
      ctx.beginPath();
      ctx.arc(rx + rw / 2, ry + rh / 2, 13 * inv, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
      ctx.lineWidth = 1.5 * inv;
      ctx.stroke();

      // Badge label on Box #1
      const label = '#1 GESER';
      const fontSize = Math.max(10, 11 * inv);
      ctx.font = `800 ${fontSize}px Plus Jakarta Sans, system-ui, sans-serif`;
      const tw = ctx.measureText(label).width + 12 * inv;
      const bh = 20 * inv;
      const by = ry >= bh + 6 * inv ? ry - bh - 5 * inv : ry + 6 * inv;
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(rx + 2 * inv, by, tw, bh);
      ctx.fillStyle = '#080c12';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, rx + 2 * inv + tw / 2, by + bh / 2);
    }
    ctx.restore();
  }, [
    activeActionLabel,
    baseDisplay.w,
    imageHeight,
    imageWidth,
    imgLoadedVersion,
    previewRects,
    zoom,
  ]);

  const clientToImageCoords = (
    clientX: number,
    clientY: number,
  ): { ix: number; iy: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas || !imageWidth || !imageHeight) return null;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      ix: ((clientX - bounds.left) / bounds.width) * imageWidth,
      iy: ((clientY - bounds.top) / bounds.height) * imageHeight,
    };
  };

  const applyZoomAroundViewportPoint = useCallback(
    (targetZoom: number, vpX: number, vpY: number) => {
      const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom));
      if (Math.abs(clampedZ - zoom) < 0.001) return;
      const contentX = (vpX - pan.x) / zoom;
      const contentY = (vpY - pan.y) / zoom;
      const nextPan = clampPan(vpX - contentX * clampedZ, vpY - contentY * clampedZ, clampedZ);
      setZoom(clampedZ);
      setPan(nextPan);
    },
    [clampPan, pan.x, pan.y, zoom],
  );

  const applyZoomRef = useRef(applyZoomAroundViewportPoint);
  applyZoomRef.current = applyZoomAroundViewportPoint;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const bounds = vp.getBoundingClientRect();
      const vpX = e.clientX - bounds.left;
      const vpY = e.clientY - bounds.top;
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      applyZoomRef.current(zoomRef.current * factor, vpX, vpY);
    };
    vp.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onNativeWheel);
  }, []);

  const beginPinch = () => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const bounds = vp.getBoundingClientRect();

    // If a single finger briefly triggered a box drag right before finger #2 landed, undo it cleanly!
    const restoreTemplate =
      dragRef.current && dragRef.current.mode !== 'pan' ? { ...dragRef.current.orig } : null;
    dragRef.current = null;
    if (restoreTemplate) {
      onChangeTemplate(restoreTemplate);
    }

    const dx = pts[1].clientX - pts[0].clientX;
    const dy = pts[1].clientY - pts[0].clientY;
    const dist = Math.max(10, Math.hypot(dx, dy));
    const midX = (pts[0].clientX + pts[1].clientX) / 2 - bounds.left;
    const midY = (pts[0].clientY + pts[1].clientY) / 2 - bounds.top;

    pinchRef.current = {
      startDist: dist,
      startMidX: midX,
      startMidY: midY,
      startZoom: zoom,
      startPanX: pan.x,
      startPanY: pan.y,
      restoreTemplate,
    };
    setActiveActionLabel('Cubit untuk Zoom / Geser');
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current;
    if (!vp) return;
    vp.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

    // Two fingers -> smooth pinch-to-zoom & pan anywhere on the image
    if (pointersRef.current.size >= 2) {
      beginPinch();
      return;
    }

    const coords = clientToImageCoords(e.clientX, e.clientY);
    if (!coords) return;

    // Explicit pan tool -> drag view smoothly with one finger
    if (toolMode === 'pan') {
      dragRef.current = {
        mode: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startImgX: coords.ix,
        startImgY: coords.iy,
        orig: { ...template },
        origPanX: pan.x,
        origPanY: pan.y,
        gapRow: 0,
        gapCol: 0,
      };
      setActiveActionLabel('Menggeser Tampilan');
      return;
    }

    const canvas = canvasRef.current;
    const bounds = canvas?.getBoundingClientRect();
    const pxScale = bounds && imageWidth > 0 ? bounds.width / imageWidth : 1;
    // Extra-generous hit radius on touch screens so fingers grab corners/edges effortlessly!
    const touchCssTol = e.pointerType === 'touch' ? 30 : 20;
    const hitTol = touchCssTol / Math.max(0.05, pxScale);

    const { x, y, width, height } = template;
    const nearLeft = Math.abs(coords.ix - x) <= hitTol;
    const nearRight = Math.abs(coords.ix - (x + width)) <= hitTol;
    const nearTop = Math.abs(coords.iy - y) <= hitTol;
    const nearBottom = Math.abs(coords.iy - (y + height)) <= hitTol;
    const withinX = coords.ix >= x - hitTol && coords.ix <= x + width + hitTol;
    const withinY = coords.iy >= y - hitTol && coords.iy <= y + height + hitTol;

    let mode: DragMode | null = null;
    let label: string | null = null;
    let gapRow = 0;
    let gapCol = 0;

    if (nearLeft && nearTop) {
      mode = 'top_left';
      label = 'Ubah Ukuran Kotak #1';
    } else if (nearRight && nearTop) {
      mode = 'top_right';
      label = 'Ubah Ukuran Kotak #1';
    } else if (nearLeft && nearBottom) {
      mode = 'bottom_left';
      label = 'Ubah Ukuran Kotak #1';
    } else if (nearRight && nearBottom) {
      mode = 'bottom_right';
      label = 'Ubah Ukuran Kotak #1';
    } else if (nearLeft && withinY) {
      mode = 'left';
      label = 'Ubah Lebar Kotak #1';
    } else if (nearRight && withinY) {
      mode = 'right';
      label = 'Ubah Lebar Kotak #1';
    } else if (nearTop && withinX) {
      mode = 'top';
      label = 'Ubah Tinggi Kotak #1';
    } else if (nearBottom && withinX) {
      mode = 'bottom';
      label = 'Ubah Tinggi Kotak #1';
    } else if (coords.ix >= x && coords.ix <= x + width && coords.iy >= y && coords.iy <= y + height) {
      mode = 'move';
      label = 'Geser Kotak #1';
    } else {
      // Check if user grabbed any replicated box (#2..#N) -> adjust spacing DIRECTLY with finger!
      const hitCopy = previewRects.slice(1).find(
        (r) =>
          coords.ix >= r.x &&
          coords.ix <= r.x + r.width &&
          coords.iy >= r.y &&
          coords.iy <= r.y + r.height,
      );
      if (hitCopy) {
        mode = 'gap';
        gapRow = hitCopy.row;
        gapCol = hitCopy.col;
        label =
          gapRow > 0 && gapCol > 0
            ? 'Atur Jarak Kotak ↔↕'
            : gapCol > 0
              ? 'Atur Jarak Kiri-Kanan ↔'
              : 'Atur Jarak Atas-Bawah ↕';
      } else {
        // Touching empty background smoothly pans the preview instead of jumping Box #1 by mistake
        mode = 'pan';
        label = zoom > 1.01 ? 'Menggeser Tampilan' : null;
      }
    }

    dragRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startImgX: coords.ix,
      startImgY: coords.iy,
      orig: { ...template },
      origPanX: pan.x,
      origPanY: pan.y,
      gapRow,
      gapCol,
    };
    setActiveActionLabel(label);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

    // Multi-touch pinch-zoom + pan
    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const vp = viewportRef.current;
      if (!vp) return;
      const bounds = vp.getBoundingClientRect();
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY));
      const midX = (pts[0].clientX + pts[1].clientX) / 2 - bounds.left;
      const midY = (pts[0].clientY + pts[1].clientY) / 2 - bounds.top;

      const p = pinchRef.current;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, p.startZoom * (dist / p.startDist)));
      const contentX = (p.startMidX - p.startPanX) / p.startZoom;
      const contentY = (p.startMidY - p.startPanY) / p.startZoom;
      const nextPan = clampPan(midX - contentX * nextZoom, midY - contentY * nextZoom, nextZoom);
      setZoom(nextZoom);
      setPan(nextPan);
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === 'pan') {
      const dxClient = e.clientX - drag.startClientX;
      const dyClient = e.clientY - drag.startClientY;
      setPan(clampPan(drag.origPanX + dxClient, drag.origPanY + dyClient, zoom));
      return;
    }

    const coords = clientToImageCoords(e.clientX, e.clientY);
    if (!coords) return;

    const dx = Math.round(coords.ix - drag.startImgX);
    const dy = Math.round(coords.iy - drag.startImgY);
    const o = drag.orig;

    if (drag.mode === 'gap') {
      const nextGapX =
        drag.gapCol > 0
          ? Math.max(0, Math.min(400, Math.round((o.gapX + dx / drag.gapCol) * 2) / 2))
          : o.gapX;
      const nextGapY =
        drag.gapRow > 0
          ? Math.max(0, Math.min(400, Math.round((o.gapY + dy / drag.gapRow) * 2) / 2))
          : o.gapY;
      onChangeTemplate({ ...template, gapX: nextGapX, gapY: nextGapY });
      return;
    }

    let { x, y, width, height } = o;

    if (drag.mode === 'move') {
      x = Math.max(0, Math.min(safeW - o.width, o.x + dx));
      y = Math.max(0, Math.min(safeH - o.height, o.y + dy));
    } else {
      if (drag.mode === 'left' || drag.mode === 'top_left' || drag.mode === 'bottom_left') {
        x = Math.max(0, Math.min(o.x + o.width - MIN_BOX_SIZE, o.x + dx));
        width = o.x + o.width - x;
      }
      if (drag.mode === 'right' || drag.mode === 'top_right' || drag.mode === 'bottom_right') {
        const right = Math.max(o.x + MIN_BOX_SIZE, Math.min(safeW, o.x + o.width + dx));
        width = right - o.x;
      }
      if (drag.mode === 'top' || drag.mode === 'top_left' || drag.mode === 'top_right') {
        y = Math.max(0, Math.min(o.y + o.height - MIN_BOX_SIZE, o.y + dy));
        height = o.y + o.height - y;
      }
      if (drag.mode === 'bottom' || drag.mode === 'bottom_left' || drag.mode === 'bottom_right') {
        const bottom = Math.max(o.y + MIN_BOX_SIZE, Math.min(safeH, o.y + o.height + dy));
        height = bottom - o.y;
      }
    }

    onChangeTemplate({ ...template, x, y, width, height });
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    try {
      viewportRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      dragRef.current = null;
      setActiveActionLabel(null);
    }
  };

  const setCountPreset = (count: number) => {
    const safeCount = Math.max(1, Math.min(100, Math.round(count) || 1));
    const currentAspect = template.width > 0 && template.height > 0 ? template.width / template.height : 1;
    const { rows, cols } = suggestGridDimensionsForCount(safeW, safeH, safeCount, currentAspect);
    const nextW = Math.max(MIN_BOX_SIZE, Math.round((safeW - template.x * 2 - template.gapX * (cols - 1)) / cols));
    const nextH = Math.max(MIN_BOX_SIZE, Math.round((safeH - template.y * 2 - template.gapY * (rows - 1)) / rows));
    onChangeTemplate({
      ...template,
      rows,
      cols,
      maxBoxes: safeCount,
      width: Math.min(safeW, nextW),
      height: Math.min(safeH, nextH),
    });
  };

  const stepRows = (delta: number) => {
    const rows = Math.max(1, Math.min(20, template.rows + delta));
    const nextH = Math.max(MIN_BOX_SIZE, Math.round((safeH - template.y * 2 - template.gapY * (rows - 1)) / rows));
    onChangeTemplate({
      ...template,
      rows,
      maxBoxes: rows * template.cols,
      height: Math.min(safeH - template.y, nextH),
    });
  };

  const stepCols = (delta: number) => {
    const cols = Math.max(1, Math.min(20, template.cols + delta));
    const nextW = Math.max(MIN_BOX_SIZE, Math.round((safeW - template.x * 2 - template.gapX * (cols - 1)) / cols));
    onChangeTemplate({
      ...template,
      cols,
      maxBoxes: template.rows * cols,
      width: Math.min(safeW - template.x, nextW),
    });
  };

  const applySymmetricGapFromBox = () => {
    const cols = Math.max(1, template.cols);
    const rows = Math.max(1, template.rows);
    const gapX =
      cols > 1
        ? Math.max(0, Math.round(((safeW - template.x * 2 - template.width * cols) / (cols - 1)) * 2) / 2)
        : 0;
    const gapY =
      rows > 1
        ? Math.max(0, Math.round(((safeH - template.y * 2 - template.height * rows) / (rows - 1)) * 2) / 2)
        : 0;
    onChangeTemplate({ ...template, gapX, gapY });
  };

  const fitAspectToCurrentBox = (ratio: number) => {
    const nextH = Math.max(MIN_BOX_SIZE, Math.round(template.width / ratio));
    if (nextH <= safeH) {
      onChangeTemplate({
        ...template,
        height: nextH,
        y: Math.min(template.y, Math.max(0, safeH - nextH)),
      });
    } else {
      const clampedH = Math.min(safeH, template.height);
      const nextW = Math.max(MIN_BOX_SIZE, Math.min(safeW, Math.round(clampedH * ratio)));
      onChangeTemplate({
        ...template,
        width: nextW,
        height: clampedH,
        x: Math.min(template.x, Math.max(0, safeW - nextW)),
        y: Math.min(template.y, Math.max(0, safeH - clampedH)),
      });
    }
  };

  const handleResetViewAndBox = () => {
    const cols = Math.max(1, template.cols);
    const rows = Math.max(1, template.rows);
    const boxW = Math.max(MIN_BOX_SIZE, Math.floor(safeW / cols));
    const boxH = Math.max(MIN_BOX_SIZE, Math.floor(safeH / rows));
    onChangeTemplate({
      ...template,
      x: 0,
      y: 0,
      width: boxW,
      height: boxH,
      gapX: 0,
      gapY: 0,
    });
    setZoom(1);
    setPan(clampPan(0, 0, 1));
  };

  const handleApplyClick = () => {
    const cutRects: CollageCutRect[] = previewRects.map((r) => ({
      id: `tpl_${r.row}_${r.col}_${r.index}`,
      ...r,
    }));
    onApplyAll(cutRects, template);
  };

  const stepperStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    background: 'rgba(15, 23, 32, 0.9)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  };

  const stepperBtnStyle: React.CSSProperties = {
    minWidth: 42,
    minHeight: 40,
    padding: 0,
    display: 'grid',
    placeItems: 'center',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Langkah 1: Pilih Jumlah Kotak & Susunan (Cukup Ketuk − / +, Tanpa Ketik Angka) */}
      <div className="scene-card-item selected" style={{ gap: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <strong style={{ fontSize: '0.92rem' }}>1. Pilih Jumlah Kotak (Cukup Ketuk)</strong>
          {categoryLabel && <span className="badge badge-cyan">{categoryLabel}</span>}
        </div>

        <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
          {[4, 6, 9, 10, 12, 16, 20, 25, 30].map((preset) => (
            <button
              key={preset}
              type="button"
              className={`scene-chip ${template.maxBoxes === preset ? 'active' : ''}`}
              style={{ minHeight: 38, minWidth: 44, padding: '6px 12px', fontSize: '0.84rem', fontWeight: 700 }}
              onClick={() => setCountPreset(preset)}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="grid-3" style={{ gap: 8 }}>
          <div className="field-group" style={{ gap: 4 }}>
            <span className="field-label">Jumlah Kotak</span>
            <div style={stepperStyle}>
              <button
                type="button"
                className="btn btn-sm"
                style={stepperBtnStyle}
                aria-label="Kurangi jumlah kotak"
                onClick={() => setCountPreset(template.maxBoxes - 1)}
                disabled={template.maxBoxes <= 1}
              >
                <Minus size={16} />
              </button>
              <strong style={{ fontSize: '1rem', minWidth: 28, textAlign: 'center' }}>
                {template.maxBoxes}
              </strong>
              <button
                type="button"
                className="btn btn-sm"
                style={stepperBtnStyle}
                aria-label="Tambah jumlah kotak"
                onClick={() => setCountPreset(template.maxBoxes + 1)}
                disabled={template.maxBoxes >= 100}
              >
                <Plus size={16} />
              </button>
            </div>
          </div>

          <div className="field-group" style={{ gap: 4 }}>
            <span className="field-label">Baris (Ke Bawah)</span>
            <div style={stepperStyle}>
              <button
                type="button"
                className="btn btn-sm"
                style={stepperBtnStyle}
                aria-label="Kurangi baris"
                onClick={() => stepRows(-1)}
                disabled={template.rows <= 1}
              >
                <Minus size={16} />
              </button>
              <strong style={{ fontSize: '1rem', minWidth: 28, textAlign: 'center' }}>
                {template.rows}
              </strong>
              <button
                type="button"
                className="btn btn-sm"
                style={stepperBtnStyle}
                aria-label="Tambah baris"
                onClick={() => stepRows(1)}
                disabled={template.rows >= 20}
              >
                <Plus size={16} />
              </button>
            </div>
          </div>

          <div className="field-group" style={{ gap: 4 }}>
            <span className="field-label">Kolom (Ke Samping)</span>
            <div style={stepperStyle}>
              <button
                type="button"
                className="btn btn-sm"
                style={stepperBtnStyle}
                aria-label="Kurangi kolom"
                onClick={() => stepCols(-1)}
                disabled={template.cols <= 1}
              >
                <Minus size={16} />
              </button>
              <strong style={{ fontSize: '1rem', minWidth: 28, textAlign: 'center' }}>
                {template.cols}
              </strong>
              <button
                type="button"
                className="btn btn-sm"
                style={stepperBtnStyle}
                aria-label="Tambah kolom"
                onClick={() => stepCols(1)}
                disabled={template.cols >= 20}
              >
                <Plus size={16} />
              </button>
            </div>
          </div>
        </div>

        <div className="row-wrap" style={{ gap: 6, justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            Susunan aktif: <strong style={{ color: '#e2e8f0' }}>{template.rows} baris × {template.cols} kolom</strong>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() =>
              onChangeTemplate({
                ...template,
                rows: template.cols,
                cols: template.rows,
              })
            }
          >
            <ArrowLeftRight size={14} />
            <span>Tukar Baris ↔ Kolom</span>
          </button>
        </div>
      </div>

      {/* Langkah 2: Atur Langsung di Gambar Pakai Jari */}
      <div className="scene-card-item" style={{ gap: 10 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div>
            <strong style={{ fontSize: '0.92rem' }}>
              2. Atur Langsung Pakai Jari (<span style={{ color: '#fbbf24' }}>#1 Kuning</span>)
            </strong>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              Geser kotak kuning, tarik titik bulat untuk besar/kecil,{' '}
              {previewRects.length > 1
                ? 'geser kotak #2 untuk atur jarak antar kotak, '
                : ''}
              dan cubit 2 jari untuk zoom.
            </div>
          </div>

          <span className="badge badge-amber" style={{ fontSize: '0.76rem' }}>
            Bentuk: {formatAspectRatioLabel(template.width, template.height)}
          </span>
        </div>

        {/* Baris Kontrol Jari: Mode & Zoom Sederhana */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div className="row-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className={`scene-chip ${toolMode === 'box' ? 'active' : ''}`}
              style={{ minHeight: 38, padding: '6px 12px', fontSize: '0.8rem' }}
              onClick={() => setToolMode('box')}
            >
              <Move size={14} style={{ marginRight: 5 }} />
              Atur Kotak
            </button>
            <button
              type="button"
              className={`scene-chip ${toolMode === 'pan' ? 'active' : ''}`}
              style={{ minHeight: 38, padding: '6px 12px', fontSize: '0.8rem' }}
              onClick={() => setToolMode('pan')}
            >
              <Hand size={14} style={{ marginRight: 5 }} />
              Geser Gambar
            </button>
          </div>

          <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ minHeight: 38, minWidth: 38, padding: 0 }}
              aria-label="Perkecil pratinjau"
              onClick={() =>
                applyZoomAroundViewportPoint(zoom / 1.35, (viewportSize.w || baseDisplay.w) / 2, baseDisplay.h / 2)
              }
              disabled={zoom <= MIN_ZOOM + 0.01}
            >
              <ZoomOut size={16} />
            </button>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, minWidth: 44, textAlign: 'center' }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ minHeight: 38, minWidth: 38, padding: 0 }}
              aria-label="Perbesar pratinjau"
              onClick={() =>
                applyZoomAroundViewportPoint(zoom * 1.35, (viewportSize.w || baseDisplay.w) / 2, baseDisplay.h / 2)
              }
              disabled={zoom >= MAX_ZOOM - 0.01}
            >
              <ZoomIn size={16} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 38, padding: '0 10px' }}
              onClick={() => {
                setZoom(1);
                setPan(clampPan(0, 0, 1));
              }}
            >
              <Maximize2 size={14} />
              <span>Pas</span>
            </button>
          </div>
        </div>

        {/* Kanvas Sentuh Langsung (Tanpa Scroll Nyangkut, Mendukung Pinch 2 Jari!) */}
        <div
          ref={viewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          style={{
            position: 'relative',
            width: '100%',
            height: imageUrl ? baseDisplay.h : 220,
            overflow: 'hidden',
            background: '#05080b',
            border: '1px solid var(--border-strong)',
            borderRadius: 14,
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            cursor: toolMode === 'pan' ? 'grab' : 'move',
          }}
        >
          {imageUrl ? (
            <canvas
              ref={canvasRef}
              style={{
                width: baseDisplay.w,
                height: baseDisplay.h,
                display: 'block',
                transformOrigin: '0 0',
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                pointerEvents: 'none',
                borderRadius: 6,
              }}
            />
          ) : (
            <div
              style={{
                height: '100%',
                display: 'grid',
                placeItems: 'center',
                color: 'var(--text-muted)',
                fontSize: '0.88rem',
              }}
            >
              Memuat pratinjau kolase...
            </div>
          )}

          {activeActionLabel && (
            <div
              style={{
                position: 'absolute',
                top: 10,
                left: '50%',
                transform: 'translateX(-50%)',
                background: 'rgba(8, 13, 18, 0.88)',
                color: '#fbbf24',
                border: '1px solid rgba(251, 191, 36, 0.5)',
                padding: '5px 12px',
                borderRadius: 999,
                fontSize: '0.78rem',
                fontWeight: 700,
                pointerEvents: 'none',
                whiteSpace: 'nowrap',
              }}
            >
              {activeActionLabel}
            </div>
          )}
        </div>

        {/* Tombol Cepat Sekali Sentuh (Tanpa Input Angka!) */}
        <div className="row-wrap" style={{ gap: 6, justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="row-wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 38 }}
              onClick={() => fitAspectToCurrentBox(16 / 9)}
            >
              Bentuk 16:9
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 38 }}
              onClick={() => fitAspectToCurrentBox(640 / 450)}
            >
              Bentuk 640×450
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 38 }}
              onClick={() => fitAspectToCurrentBox(1)}
            >
              Bentuk 1:1
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 38 }}
              onClick={applySymmetricGapFromBox}
            >
              Ratakan Jarak
            </button>
          </div>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ minHeight: 38 }}
            onClick={handleResetViewAndBox}
          >
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Langkah 3: Lakukan untuk Semua */}
      <div className={categoriesCount > 1 && onApplyAllCategories ? 'grid-2' : ''} style={{ gap: 10 }}>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          style={{ width: '100%' }}
          disabled={processing || previewRects.length === 0}
          onClick={handleApplyClick}
        >
          <CheckCheck size={18} />
          <span>Lakukan untuk Semua ({previewRects.length} Kotak)</span>
        </button>

        {categoriesCount > 1 && onApplyAllCategories && (
          <button
            type="button"
            className="btn btn-cyan btn-lg"
            style={{ width: '100%' }}
            disabled={processing || previewRects.length === 0}
            onClick={() => onApplyAllCategories(template)}
          >
            <Layers size={18} />
            <span>Terapkan ke Semua Foto ({categoriesCount})</span>
          </button>
        )}
      </div>
    </div>
  );
};
