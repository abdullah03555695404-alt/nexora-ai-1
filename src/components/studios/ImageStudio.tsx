import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Crop,
  Download,
  Eraser,
  Eye,
  FlipHorizontal,
  FlipVertical,
  FolderOpen,
  Layers,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  ScanText,
  Sliders,
  Sparkles,
  Trash2,
  Type as TypeIcon,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { TranslationPack } from '../../i18n/translations';
import type { Lang } from '../../types/nexora';
import {
  deleteImageProject,
  listSavedImageProjects,
  saveImageProject,
  type SavedImageProject,
} from '../../utils/mediaProjectStore';
import { STICKER_PRESETS } from '../../utils/stickerPresets';
import { ConfirmModal } from '../ConfirmModal';

interface ImageStudioProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

interface TextLayer {
  id: string;
  text: string;
  xPct: number;
  yPct: number;
  fontSize: number;
  color: string;
  fontFamily: string;
  opacity: number;
  shadow: boolean;
  bgBox: boolean;
}

interface EditSnapshot {
  imgSrc: string | null;
  brightness: number;
  contrast: number;
  saturation: number;
  sharpness: number;
  blur: number;
  grayscale: number;
  sepia: number;
  hueRotate: number;
  vignette: number;
  invert: boolean;
  rotation: number;
  straighten: number;
  flipH: boolean;
  flipV: boolean;
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  targetWidth: number;
  targetHeight: number;
  textLayers: TextLayer[];
}

interface StudioCapabilities {
  ai?: {
    promptEnhancer?: { ready: boolean };
    visionOcr?: { ready: boolean };
    imageGeneration?: {
      gemini?: { ready: boolean; envRequired: string };
      openai?: { ready: boolean; envRequired: string };
      custom?: { ready: boolean; envRequired: string; models?: string[] };
    };
    backgroundRemovalApi?: {
      removebg?: { ready: boolean; envRequired: string };
    };
  };
}

interface MediaHistoryItem {
  id: string;
  prompt: string;
  provider: string;
  model: string;
  aspect_ratio: string;
  status: string;
  result_url: string;
  created_at: number;
}

const FILTER_PRESETS: Array<{
  id: string;
  label: string;
  patch: Partial<EditSnapshot>;
}> = [
  {
    id: 'original',
    label: 'Original',
    patch: { brightness: 100, contrast: 100, saturation: 100, sharpness: 0, blur: 0, grayscale: 0, sepia: 0, hueRotate: 0, vignette: 0, invert: false },
  },
  {
    id: 'vivid',
    label: 'Vivid',
    patch: { brightness: 104, contrast: 112, saturation: 138, sharpness: 22, grayscale: 0, sepia: 0, hueRotate: 0, vignette: 10, invert: false },
  },
  {
    id: 'warm',
    label: 'Warm Cinema',
    patch: { brightness: 102, contrast: 110, saturation: 115, sharpness: 12, sepia: 24, hueRotate: -6, vignette: 24, invert: false },
  },
  {
    id: 'cool',
    label: 'Cool Crisp',
    patch: { brightness: 103, contrast: 112, saturation: 94, sharpness: 28, sepia: 0, hueRotate: 14, vignette: 10, invert: false },
  },
  {
    id: 'noir',
    label: 'B&W Noir',
    patch: { brightness: 98, contrast: 132, saturation: 0, sharpness: 20, grayscale: 100, sepia: 0, vignette: 35, invert: false },
  },
  {
    id: 'vintage',
    label: 'Vintage',
    patch: { brightness: 96, contrast: 92, saturation: 78, sharpness: 0, sepia: 46, vignette: 38, invert: false },
  },
  {
    id: 'matte',
    label: 'Soft Matte',
    patch: { brightness: 106, contrast: 88, saturation: 90, sharpness: 0, sepia: 10, blur: 0, vignette: 14, invert: false },
  },
];

function createInitialState(imgSrc: string | null = null): EditSnapshot {
  return {
    imgSrc,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    sharpness: 0,
    blur: 0,
    grayscale: 0,
    sepia: 0,
    hueRotate: 0,
    vignette: 0,
    invert: false,
    rotation: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
    cropX: 0,
    cropY: 0,
    cropW: 100,
    cropH: 100,
    targetWidth: 0,
    targetHeight: 0,
    textLayers: [],
  };
}

function applyUnsharpConvolution(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  amountPct: number
): void {
  const mix = Math.min(1.5, Math.max(0, amountPct / 100));
  if (mix <= 0 || w < 3 || h < 3) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;
  const center = 1 + 4 * mix;
  const edge = -mix;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = (row + x) * 4;
      const up = ((y - 1) * w + x) * 4;
      const dn = ((y + 1) * w + x) * 4;
      const lf = idx - 4;
      const rt = idx + 4;
      dst[idx] = src[idx] * center + (src[up] + src[dn] + src[lf] + src[rt]) * edge;
      dst[idx + 1] = src[idx + 1] * center + (src[up + 1] + src[dn + 1] + src[lf + 1] + src[rt + 1]) * edge;
      dst[idx + 2] = src[idx + 2] * center + (src[up + 2] + src[dn + 2] + src[lf + 2] + src[rt + 2]) * edge;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

export const ImageStudio: React.FC<ImageStudioProps> = ({
  lang,
  t,
  authToken,
  onSaveOutput,
  onUsageChange,
}) => {
  const [tab, setTab] = useState<'adjust' | 'text' | 'bg' | 'ai'>('adjust');
  const [history, setHistory] = useState<EditSnapshot[]>([createInitialState(null)]);
  const [histIdx, setHistIdx] = useState(0);
  const current = history[histIdx] || createInitialState(null);

  const [originalSrc, setOriginalSrc] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [zoom, setZoom] = useState<'fit' | '50' | '100' | '150'>('fit');
  const [lockAspect, setLockAspect] = useState(true);
  const [exportFormat, setExportFormat] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [exportQuality, setExportQuality] = useState(92);
  const [savedNotice, setSavedNotice] = useState(false);

  // Saved image projects (IndexedDB)
  const [activeSavedProjectId, setActiveSavedProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState('NEXORA Image Project');
  const [savedProjects, setSavedProjects] = useState<SavedImageProject[]>([]);
  const [showSavedProjects, setShowSavedProjects] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  // Sticker/Logo image overlay
  const [overlayImgSrc, setOverlayImgSrc] = useState<string | null>(null);
  const [overlayX, setOverlayX] = useState(82);
  const [overlayY, setOverlayY] = useState(82);
  const [overlayScale, setOverlayScale] = useState(22);
  const [overlayOpacity, setOverlayOpacity] = useState(90);

  // Free Local Chroma Background Remover controls
  const [chromaColor, setChromaColor] = useState('#ffffff');
  const [chromaTolerance, setChromaTolerance] = useState(38);
  const [chromaFeather, setChromaFeather] = useState(12);

  // Vision + AI Generation/Edit state
  const [capabilities, setCapabilities] = useState<StudioCapabilities | null>(null);
  const [visionPrompt, setVisionPrompt] = useState('');
  const [visionOutput, setVisionOutput] = useState('');
  const [aiGenPrompt, setAiGenPrompt] = useState('');
  const [aiGenProvider, setAiGenProvider] = useState<'gemini' | 'openai' | 'custom'>('gemini');
  const [aiGenModel, setAiGenModel] = useState('gemini-3.1-flash-lite-image');
  const [aiAspect, setAiAspect] = useState('1:1');
  const [aiImageSize, setAiImageSize] = useState<'1K' | '2K' | '4K'>('1K');
  const [aiEditInstruction, setAiEditInstruction] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiHistory, setAiHistory] = useState<MediaHistoryItem[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseImageElRef = useRef<HTMLImageElement | null>(null);
  const overlayImageElRef = useRef<HTMLImageElement | null>(null);

  const loadAiHistory = useCallback(async () => {
    if (!authToken) {
      setAiHistory([]);
      return;
    }
    try {
      const resp = await fetch('/api/studio/history?kind=image', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (resp.ok) {
        const d = (await resp.json()) as { items?: MediaHistoryItem[] };
        setAiHistory(Array.isArray(d.items) ? d.items : []);
      }
    } catch {
      // Ignore non-critical history errors
    }
  }, [authToken]);

  // Load studio capabilities safely (GET always 200 OK)
  useEffect(() => {
    fetch('/api/studio/capabilities')
      .then((r) => (r.ok ? (r.json() as Promise<StudioCapabilities>) : null))
      .then((d) => {
        if (d) setCapabilities(d);
      })
      .catch(() => {});

    void listSavedImageProjects().then(setSavedProjects);
    void loadAiHistory();
  }, [loadAiHistory]);

  const commitState = useCallback(
    (updater: (prev: EditSnapshot) => EditSnapshot) => {
      setHistory((prevHist) => {
        const base = prevHist[histIdx] || createInitialState(null);
        const next = updater(base);
        const sliced = prevHist.slice(0, histIdx + 1);
        const merged = [...sliced, next].slice(-30);
        setHistIdx(merged.length - 1);
        return merged;
      });
    },
    [histIdx]
  );

  const canUndo = histIdx > 0;
  const canRedo = histIdx < history.length - 1;

  const undo = useCallback(() => {
    if (canUndo) setHistIdx((i) => Math.max(0, i - 1));
  }, [canUndo]);

  const redo = useCallback(() => {
    if (canRedo) setHistIdx((i) => Math.min(history.length - 1, i + 1));
  }, [canRedo, history.length]);

  // Keyboard Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  // Load main image element whenever current.imgSrc changes
  useEffect(() => {
    if (!current.imgSrc) {
      baseImageElRef.current = null;
      setNaturalSize({ w: 0, h: 0 });
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      baseImageElRef.current = img;
      setNaturalSize({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height });
      drawCanvas();
    };
    img.src = current.imgSrc;
  }, [current.imgSrc]);

  useEffect(() => {
    if (!overlayImgSrc) {
      overlayImageElRef.current = null;
      drawCanvas();
      return;
    }
    const ov = new Image();
    ov.crossOrigin = 'anonymous';
    ov.onload = () => {
      overlayImageElRef.current = ov;
      drawCanvas();
    };
    ov.src = overlayImgSrc;
  }, [overlayImgSrc]);

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = baseImageElRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    if (compareOriginal) {
      const origW = img.naturalWidth || img.width;
      const origH = img.naturalHeight || img.height;
      canvas.width = origW;
      canvas.height = origH;
      ctx.clearRect(0, 0, origW, origH);
      ctx.drawImage(img, 0, 0, origW, origH);
      return;
    }

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const sx = Math.round((current.cropX / 100) * srcW);
    const sy = Math.round((current.cropY / 100) * srcH);
    const sw = Math.max(16, Math.round((current.cropW / 100) * srcW));
    const sh = Math.max(16, Math.round((current.cropH / 100) * srcH));

    const swapped = current.rotation % 180 !== 0;
    const baseOutW = current.targetWidth > 0 ? current.targetWidth : swapped ? sh : sw;
    const baseOutH = current.targetHeight > 0 ? current.targetHeight : swapped ? sw : sh;

    canvas.width = baseOutW;
    canvas.height = baseOutH;
    ctx.clearRect(0, 0, baseOutW, baseOutH);

    ctx.save();
    ctx.filter = [
      `brightness(${current.brightness}%)`,
      `contrast(${current.contrast}%)`,
      `saturate(${current.saturation}%)`,
      `blur(${current.blur}px)`,
      `grayscale(${current.grayscale}%)`,
      `sepia(${current.sepia}%)`,
      `hue-rotate(${current.hueRotate}deg)`,
      current.invert ? 'invert(100%)' : '',
    ]
      .filter(Boolean)
      .join(' ');

    ctx.translate(baseOutW / 2, baseOutH / 2);
    ctx.rotate(((current.rotation + current.straighten) * Math.PI) / 180);
    ctx.scale(current.flipH ? -1 : 1, current.flipV ? -1 : 1);

    const drawW = swapped ? baseOutH : baseOutW;
    const drawH = swapped ? baseOutW : baseOutH;
    ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    // Real Canvas Unsharp Mask Sharpening
    if (current.sharpness > 0) {
      applyUnsharpConvolution(ctx, baseOutW, baseOutH, current.sharpness);
    }

    // Vignette
    if (current.vignette > 0) {
      const grad = ctx.createRadialGradient(
        baseOutW / 2,
        baseOutH / 2,
        Math.min(baseOutW, baseOutH) * 0.25,
        baseOutW / 2,
        baseOutH / 2,
        Math.max(baseOutW, baseOutH) * 0.72
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${(current.vignette / 100) * 0.8})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, baseOutW, baseOutH);
    }

    // Image sticker / logo overlay
    const ov = overlayImageElRef.current;
    if (ov) {
      ctx.save();
      ctx.globalAlpha = overlayOpacity / 100;
      const targetOvW = Math.max(24, (baseOutW * overlayScale) / 100);
      const ratio = ov.height / Math.max(1, ov.width);
      const targetOvH = targetOvW * ratio;
      const ox = (overlayX / 100) * baseOutW - targetOvW / 2;
      const oy = (overlayY / 100) * baseOutH - targetOvH / 2;
      ctx.drawImage(ov, ox, oy, targetOvW, targetOvH);
      ctx.restore();
    }

    // Text & Watermark Layers
    for (const layer of current.textLayers) {
      if (!layer.text.trim()) continue;
      ctx.save();
      ctx.globalAlpha = layer.opacity / 100;
      const pxFont = Math.max(14, Math.round((layer.fontSize / 1000) * Math.max(baseOutW, 600)));
      ctx.font = `700 ${pxFont}px ${layer.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tx = (layer.xPct / 100) * baseOutW;
      const ty = (layer.yPct / 100) * baseOutH;

      if (layer.bgBox) {
        const metrics = ctx.measureText(layer.text);
        const boxW = metrics.width + pxFont * 0.9;
        const boxH = pxFont * 1.45;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.beginPath();
        ctx.roundRect(tx - boxW / 2, ty - boxH / 2, boxW, boxH, 10);
        ctx.fill();
      }

      if (layer.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
      }
      ctx.fillStyle = layer.color;
      ctx.fillText(layer.text, tx, ty);
      ctx.restore();
    }
  }, [current, compareOriginal, overlayX, overlayY, overlayScale, overlayOpacity]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  const loadDataUrlIntoEditor = (dataUrl: string, resetHistory = false) => {
    setErrorMsg('');
    if (resetHistory) {
      setOriginalSrc(dataUrl);
      setHistory([createInitialState(dataUrl)]);
      setHistIdx(0);
    } else {
      commitState((prev) => ({
        ...prev,
        imgSrc: dataUrl,
        cropX: 0,
        cropY: 0,
        cropW: 100,
        cropH: 100,
        targetWidth: 0,
        targetHeight: 0,
        rotation: 0,
        straighten: 0,
        flipH: false,
        flipV: false,
      }));
    }
  };

  const handleUploadFile = (file: File) => {
    setErrorMsg('');
    setStatusMsg('');
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a valid image file (PNG, JPEG, WebP, GIF).');
      return;
    }
    if (file.size === 0) {
      setErrorMsg('The selected image file is empty (0 bytes).');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setErrorMsg('Image exceeds 25 MB limit. Please choose a smaller file.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setErrorMsg('Failed to read the selected image file.');
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const probe = new Image();
      probe.onerror = () => setErrorMsg('Could not decode image file. It may be corrupted or unsupported.');
      probe.onload = () => {
        setActiveSavedProjectId(null);
        const w = probe.naturalWidth || probe.width;
        const h = probe.naturalHeight || probe.height;
        const maxSide = 2400;
        if (w > maxSide || h > maxSide) {
          const scale = maxSide / Math.max(w, h);
          const sw = Math.round(w * scale);
          const sh = Math.round(h * scale);
          const off = document.createElement('canvas');
          off.width = sw;
          off.height = sh;
          const ctx = off.getContext('2d');
          if (ctx) {
            ctx.drawImage(probe, 0, 0, sw, sh);
            const scaledUrl = off.toDataURL('image/png');
            loadDataUrlIntoEditor(scaledUrl, true);
            setStatusMsg(`Large ${w}×${h} image scaled to ${sw}×${sh} px for fast, smooth mobile editing.`);
            return;
          }
        }
        loadDataUrlIntoEditor(rawUrl, true);
      };
      probe.src = rawUrl;
    };
    reader.readAsDataURL(file);
  };

  // Real local histogram contrast & color auto-enhance
  const applyLocalAutoEnhance = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    let minL = 255;
    let maxL = 0;
    const step = Math.max(4, Math.floor((w * h) / 15000) * 4);
    for (let i = 0; i < data.length; i += step) {
      if (data[i + 3] < 20) continue;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }

    const spread = Math.max(40, maxL - minL);
    const boostContrast = Math.min(132, Math.max(106, Math.round((235 / spread) * 100)));
    const mid = (minL + maxL) / 2;
    const boostBrightness = Math.min(115, Math.max(92, Math.round(100 + (128 - mid) * 0.18)));

    commitState((prev) => ({
      ...prev,
      contrast: boostContrast,
      brightness: boostBrightness,
      saturation: Math.min(130, Math.max(112, prev.saturation)),
    }));
    setStatusMsg('Applied local luminance & contrast enhancement.');
  };

  // Real local chroma-key background remover (with transparent PNG alpha feathering)
  const applyLocalChromaRemoval = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const hex = chromaColor.replace('#', '');
    const tr = parseInt(hex.slice(0, 2), 16) || 255;
    const tg = parseInt(hex.slice(2, 4), 16) || 255;
    const tb = parseInt(hex.slice(4, 6), 16) || 255;

    const w = canvas.width;
    const h = canvas.height;
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const tol = chromaTolerance * 2.2;
    const featherRange = Math.max(1, chromaFeather * 2.2);

    for (let i = 0; i < d.length; i += 4) {
      const dr = d[i] - tr;
      const dg = d[i + 1] - tg;
      const db = d[i + 2] - tb;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= tol) {
        d[i + 3] = 0;
      } else if (dist < tol + featherRange) {
        const factor = (dist - tol) / featherRange;
        d[i + 3] = Math.round(d[i + 3] * factor);
      }
    }

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    off.getContext('2d')?.putImageData(imgData, 0, 0);
    loadDataUrlIntoEditor(off.toDataURL('image/png'), false);
    setExportFormat('png');
    setStatusMsg('Transparent background applied locally. Export as PNG to preserve transparency.');
  };

  const sampleCornerColor = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const p = ctx.getImageData(2, 2, 1, 1).data;
    const toHex = (n: number) => n.toString(16).padStart(2, '0');
    setChromaColor(`#${toHex(p[0])}${toHex(p[1])}${toHex(p[2])}`);
  };

  const applyAspectCrop = (ratioW: number, ratioH: number) => {
    if (!naturalSize.w || !naturalSize.h) return;
    const targetRatio = ratioW / ratioH;
    const curRatio = naturalSize.w / naturalSize.h;
    if (curRatio > targetRatio) {
      const wPct = Math.round((targetRatio / curRatio) * 100);
      const xPct = Math.round((100 - wPct) / 2);
      commitState((p) => ({ ...p, cropX: xPct, cropY: 0, cropW: wPct, cropH: 100 }));
    } else {
      const hPct = Math.round((curRatio / targetRatio) * 100);
      const yPct = Math.round((100 - hPct) / 2);
      commitState((p) => ({ ...p, cropX: 0, cropY: yPct, cropW: 100, cropH: hPct }));
    }
  };

  const addTextLayer = () => {
    const newLayer: TextLayer = {
      id: crypto.randomUUID(),
      text: lang === 'ur' ? 'نیکسورا AI' : lang === 'ar' ? 'نيكسورا AI' : 'NEXORA AI',
      xPct: 50,
      yPct: 86,
      fontSize: 42,
      color: '#ffffff',
      fontFamily: '"Plus Jakarta Sans", "Noto Nastaliq Urdu", "Cairo", sans-serif',
      opacity: 92,
      shadow: true,
      bgBox: false,
    };
    commitState((p) => ({ ...p, textLayers: [...p.textLayers, newLayer] }));
  };

  const updateTextLayer = (id: string, patch: Partial<TextLayer>) => {
    commitState((p) => ({
      ...p,
      textLayers: p.textLayers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }));
  };

  const handleRemoveBgApi = async () => {
    const dataUrl = canvasRef.current?.toDataURL('image/png') || current.imgSrc;
    if (!dataUrl) return;
    setAiLoading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/studio/image/remove-bg', {
        method: 'POST',
        headers,
        body: JSON.stringify({ imageBase64: dataUrl }),
      });
      const data = (await resp.json()) as { imageDataUrl?: string; error?: string };
      if (!resp.ok || !data.imageDataUrl) throw new Error(data.error || `HTTP ${resp.status}`);
      loadDataUrlIntoEditor(data.imageDataUrl, false);
      setExportFormat('png');
      setStatusMsg('Background removed cleanly via Remove.bg API.');
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Background removal failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleVision = async (mode: 'ocr' | 'analyze') => {
    const dataUrl = canvasRef.current?.toDataURL('image/png') || current.imgSrc;
    if (!dataUrl) return;
    setAiLoading(true);
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/vision', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/png',
          mode,
          prompt: visionPrompt,
          lang,
        }),
      });
      const data = (await resp.json()) as { text?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Vision request failed.');
      setVisionOutput(data.text || '');
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Vision request failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleEnhancePrompt = async () => {
    if (!aiGenPrompt.trim()) return;
    setAiLoading(true);
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/studio/prompt-enhance', {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: aiGenPrompt, medium: 'image', lang }),
      });
      const data = (await resp.json()) as { enhancedPrompt?: string; error?: string };
      if (!resp.ok || !data.enhancedPrompt) throw new Error(data.error || 'Prompt enhance failed.');
      setAiGenPrompt(data.enhancedPrompt);
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Prompt enhancement failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleGenerateAiImage = async () => {
    if (!aiGenPrompt.trim()) return;
    setAiLoading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/studio/image/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: aiGenPrompt,
          provider: aiGenProvider,
          model: aiGenModel,
          aspectRatio: aiAspect,
          imageSize: aiImageSize,
        }),
      });
      const data = (await resp.json()) as { imageDataUrl?: string; error?: string };
      if (!resp.ok || !data.imageDataUrl) throw new Error(data.error || `HTTP ${resp.status}`);
      loadDataUrlIntoEditor(data.imageDataUrl, true);
      setStatusMsg('Generated AI image loaded onto Canvas.');
      onUsageChange();
      void loadAiHistory();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI image generation failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiEditImage = async () => {
    const dataUrl = canvasRef.current?.toDataURL('image/png') || current.imgSrc;
    if (!dataUrl || !aiEditInstruction.trim()) return;
    setAiLoading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/studio/image/edit', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: 'image/png',
          instruction: aiEditInstruction,
          model: aiGenModel,
        }),
      });
      const data = (await resp.json()) as { imageDataUrl?: string; error?: string };
      if (!resp.ok || !data.imageDataUrl) throw new Error(data.error || `HTTP ${resp.status}`);
      loadDataUrlIntoEditor(data.imageDataUrl, false);
      setStatusMsg('AI edit applied and pushed to Undo history.');
      onUsageChange();
      void loadAiHistory();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI image edit failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleDownload = () => {
    if (!canvasRef.current) return;
    const dataUrl = canvasRef.current.toDataURL(`image/${exportFormat}`, exportQuality / 100);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `nexora-image-${Date.now()}.${exportFormat}`;
    a.click();
  };

  const geminiImageReady = Boolean(capabilities?.ai?.imageGeneration?.gemini?.ready);
  const openaiImageReady = Boolean(capabilities?.ai?.imageGeneration?.openai?.ready);
  const customImageReady = Boolean(capabilities?.ai?.imageGeneration?.custom?.ready);
  const removeBgReady = Boolean(capabilities?.ai?.backgroundRemovalApi?.removebg?.ready);

  const handleSaveImageProject = async (saveAsCopy = false) => {
    if (!current.imgSrc) {
      setErrorMsg('Load or generate an image before saving a project.');
      return;
    }
    setErrorMsg('');
    try {
      const targetId = !saveAsCopy && activeSavedProjectId ? activeSavedProjectId : crypto.randomUUID();
      const baseName = projectName.trim() || `Image Project ${new Date().toLocaleTimeString()}`;
      const record: SavedImageProject = {
        id: targetId,
        name: saveAsCopy ? `${baseName} (Copy)` : baseName,
        updatedAt: Date.now(),
        originalSrc,
        snapshot: current as unknown as Record<string, unknown>,
        overlay: {
          src: overlayImgSrc,
          x: overlayX,
          y: overlayY,
          scale: overlayScale,
          opacity: overlayOpacity,
        },
        exportFormat,
        exportQuality,
      };
      await saveImageProject(record);
      setActiveSavedProjectId(record.id);
      if (saveAsCopy) setProjectName(record.name);
      setSavedProjects(await listSavedImageProjects());
      setStatusMsg(
        saveAsCopy
          ? `Saved copy "${record.name}" locally.`
          : `Saved editable image project "${record.name}" locally.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save image project.');
    }
  };

  const handleOpenSavedImageProject = (proj: SavedImageProject) => {
    setErrorMsg('');
    const restored: EditSnapshot = {
      ...createInitialState(null),
      ...(proj.snapshot as Partial<EditSnapshot>),
      sharpness: Number((proj.snapshot as Partial<EditSnapshot>).sharpness || 0),
    };
    setActiveSavedProjectId(proj.id);
    setProjectName(proj.name);
    setOriginalSrc(proj.originalSrc || restored.imgSrc);
    setHistory([restored]);
    setHistIdx(0);
    setOverlayImgSrc(proj.overlay?.src || null);
    setOverlayX(proj.overlay?.x ?? 82);
    setOverlayY(proj.overlay?.y ?? 82);
    setOverlayScale(proj.overlay?.scale ?? 22);
    setOverlayOpacity(proj.overlay?.opacity ?? 90);
    setExportFormat(proj.exportFormat || 'png');
    setExportQuality(proj.exportQuality ?? 92);
    setShowSavedProjects(false);
    setStatusMsg(`Reopened image project "${proj.name}".`);
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {[
            { id: 'adjust' as const, label: 'Adjust & Crop', icon: Sliders },
            { id: 'text' as const, label: 'Text & Overlays', icon: TypeIcon },
            { id: 'bg' as const, label: 'BG Removal & OCR', icon: Eraser },
            { id: 'ai' as const, label: 'AI Create & Edit', icon: Sparkles },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[38px] px-3 text-xs font-medium rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title="Undo (Ctrl+Z)"
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title="Redo (Ctrl+Y)"
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>Redo</span>
          </button>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums px-1">
            {histIdx + 1}/{history.length}
          </span>
          <button
            type="button"
            disabled={!originalSrc}
            onClick={() =>
              setPendingConfirm({
                title: 'Reset Image Adjustments?',
                message: 'Reset all edits, crops, and text layers back to the original uploaded image?',
                onConfirm: () => {
                  loadDataUrlIntoEditor(originalSrc!, true);
                  setPendingConfirm(null);
                },
              })
            }
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
          <button
            type="button"
            disabled={!current.imgSrc}
            onClick={() => void handleSaveImageProject(false)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{activeSavedProjectId ? 'Update Project' : 'Save Project'}</span>
          </button>
          {activeSavedProjectId && (
            <button
              type="button"
              disabled={!current.imgSrc}
              onClick={() => void handleSaveImageProject(true)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <span>{t.common.saveCopy}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSavedProjects((v) => !v)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects ({savedProjects.length})</span>
          </button>
          <label className="min-h-[38px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Image</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {showSavedProjects && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Image Projects (Reopen Layers &amp; Adjustments)
            </h3>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Project name..."
              className="min-h-[34px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          {savedProjects.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No saved image projects yet. Load or edit an image and click Save Project.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-52 overflow-y-auto">
              {savedProjects.map((proj) => (
                <div key={proj.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{proj.name}</p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {new Date(proj.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenSavedImageProject(proj)}
                      className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      aria-label={`${t.common.delete} ${proj.name}`}
                      onClick={() =>
                        setPendingConfirm({
                          title: t.common.confirmDelete,
                          message: `Delete saved image project "${proj.name}" from browser storage?`,
                          onConfirm: () => {
                            void (async () => {
                              await deleteImageProject(proj.id);
                              if (activeSavedProjectId === proj.id) setActiveSavedProjectId(null);
                              setSavedProjects(await listSavedImageProjects());
                              setPendingConfirm(null);
                            })();
                          },
                        })
                      }
                      className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Preview Stage */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2 font-mono tabular-nums">
              {naturalSize.w > 0 ? (
                <>
                  <span>
                    {canvasRef.current?.width || naturalSize.w} ×{' '}
                    {canvasRef.current?.height || naturalSize.h} px
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Crop {current.cropW}% × {current.cropH}%
                  </span>
                </>
              ) : (
                <span>No image loaded</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {current.imgSrc && (
                <>
                  <button
                    type="button"
                    onClick={() => setCompareOriginal((v) => !v)}
                    className={`min-h-[32px] px-2.5 rounded-md border text-xs inline-flex items-center gap-1 ${
                      compareOriginal
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{compareOriginal ? 'Showing Original' : 'Compare Original'}</span>
                  </button>
                  <select
                    aria-label="Preview zoom"
                    value={zoom}
                    onChange={(e) => setZoom(e.target.value as 'fit' | '50' | '100' | '150')}
                    className="min-h-[32px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  >
                    <option value="fit">Fit</option>
                    <option value="50">50%</option>
                    <option value="100">100%</option>
                    <option value="150">150%</option>
                  </select>
                </>
              )}
            </div>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleUploadFile(f);
            }}
            className="min-h-[380px] max-h-[540px] overflow-auto rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center p-4"
            style={{
              backgroundImage:
                'linear-gradient(45deg, rgba(148,163,184,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(148,163,184,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(148,163,184,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(148,163,184,0.14) 75%)',
              backgroundSize: '20px 20px',
              backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
            }}
          >
            {current.imgSrc ? (
              <canvas
                ref={canvasRef}
                style={{
                  width: zoom === 'fit' ? 'auto' : `${zoom}%`,
                  maxWidth: zoom === 'fit' ? '100%' : 'none',
                  maxHeight: zoom === 'fit' ? '480px' : 'none',
                }}
                className="object-contain rounded shadow-sm"
              />
            ) : (
              <div className="text-center space-y-2 max-w-sm">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  Drag & drop or upload an image to edit
                </p>
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Supports PNG, JPEG, WebP, GIF · Local Crop, Resize, Color Grading, Text Layers, Chroma BG Removal, Auto Enhance & Vision OCR.
                </p>
              </div>
            )}
          </div>

          {/* Export Bar */}
          {current.imgSrc && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Export image format"
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'png' | 'jpeg' | 'webp')}
                  className="min-h-[38px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 uppercase"
                >
                  <option value="png">PNG (Lossless)</option>
                  <option value="jpeg">JPEG</option>
                  <option value="webp">WebP</option>
                </select>
                {exportFormat !== 'png' && (
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <span>Quality</span>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={exportQuality}
                      onChange={(e) => setExportQuality(Number(e.target.value))}
                      className="w-24"
                    />
                    <span className="font-mono tabular-nums">{exportQuality}%</span>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!canvasRef.current) return;
                    const uri = canvasRef.current.toDataURL(`image/${exportFormat}`, exportQuality / 100);
                    onSaveOutput(`Image Edit (${exportFormat.toUpperCase()})`, uri, 'image');
                    setSavedNotice(true);
                    setTimeout(() => setSavedNotice(false), 1800);
                  }}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savedNotice ? t.common.saved : t.common.saveFile}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="min-h-[38px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download {exportFormat.toUpperCase()}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Controls Panel */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
          {tab === 'adjust' && (
            <>
              {/* Filter Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Filter Presets & Enhancement
                  </span>
                  <button
                    type="button"
                    disabled={!current.imgSrc}
                    onClick={applyLocalAutoEnhance}
                    className="min-h-[32px] px-2.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Auto Enhance</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                  {FILTER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!current.imgSrc}
                      onClick={() => commitState((p) => ({ ...p, ...preset.patch }))}
                      className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:border-blue-500 disabled:opacity-40 truncate"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Color Sliders */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                {[
                  { key: 'brightness' as const, label: 'Brightness', min: 20, max: 200, unit: '%' },
                  { key: 'contrast' as const, label: 'Contrast', min: 20, max: 200, unit: '%' },
                  { key: 'saturation' as const, label: 'Saturation', min: 0, max: 200, unit: '%' },
                  { key: 'sharpness' as const, label: 'Sharpness', min: 0, max: 100, unit: '%' },
                  { key: 'hueRotate' as const, label: 'Hue Shift', min: -180, max: 180, unit: '°' },
                  { key: 'blur' as const, label: 'Blur', min: 0, max: 15, unit: 'px' },
                  { key: 'grayscale' as const, label: 'Grayscale', min: 0, max: 100, unit: '%' },
                  { key: 'sepia' as const, label: 'Sepia', min: 0, max: 100, unit: '%' },
                  { key: 'vignette' as const, label: 'Vignette', min: 0, max: 100, unit: '%' },
                ].map((ctrl) => (
                  <label key={ctrl.key} className="block text-xs space-y-1">
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>{ctrl.label}</span>
                      <span className="font-mono tabular-nums">
                        {current[ctrl.key]}
                        {ctrl.unit}
                      </span>
                    </div>
                    <input
                      type="range"
                      disabled={!current.imgSrc}
                      min={ctrl.min}
                      max={ctrl.max}
                      value={current[ctrl.key]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        commitState((p) => ({ ...p, [ctrl.key]: val }));
                      }}
                      className="w-full"
                    />
                  </label>
                ))}
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!current.imgSrc}
                    checked={current.invert}
                    onChange={(e) => commitState((p) => ({ ...p, invert: e.target.checked }))}
                  />
                  <span>Invert Colors</span>
                </label>
              </div>

              {/* Rotate, Straighten & Flip */}
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!current.imgSrc}
                    onClick={() => commitState((p) => ({ ...p, rotation: (p.rotation + 90) % 360 }))}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Rotate 90°</span>
                  </button>
                  <button
                    type="button"
                    disabled={!current.imgSrc}
                    onClick={() => commitState((p) => ({ ...p, flipH: !p.flipH }))}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" />
                    <span>Flip H</span>
                  </button>
                  <button
                    type="button"
                    disabled={!current.imgSrc}
                    onClick={() => commitState((p) => ({ ...p, flipV: !p.flipV }))}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <FlipVertical className="w-3.5 h-3.5" />
                    <span>Flip V</span>
                  </button>
                </div>

                <label className="block text-xs space-y-1">
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Straighten Angle</span>
                    <span className="font-mono tabular-nums">{current.straighten}°</span>
                  </div>
                  <input
                    type="range"
                    disabled={!current.imgSrc}
                    min={-45}
                    max={45}
                    value={current.straighten}
                    onChange={(e) => commitState((p) => ({ ...p, straighten: Number(e.target.value) }))}
                    className="w-full"
                  />
                </label>
              </div>

              {/* Crop & Resize */}
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Crop className="w-3.5 h-3.5" />
                  <span>Crop Ratio & Resize</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!current.imgSrc}
                    onClick={() => commitState((p) => ({ ...p, cropX: 0, cropY: 0, cropW: 100, cropH: 100 }))}
                    className="min-h-[36px] px-3 rounded-md border border-slate-200 dark:border-slate-700 text-xs disabled:opacity-40"
                  >
                    Full
                  </button>
                  {[
                    [1, 1],
                    [16, 9],
                    [9, 16],
                    [4, 3],
                    [3, 4],
                  ].map(([rw, rh]) => (
                    <button
                      key={`${rw}:${rh}`}
                      type="button"
                      disabled={!current.imgSrc}
                      onClick={() => applyAspectCrop(rw, rh)}
                      className="min-h-[36px] px-3 rounded-md border border-slate-200 dark:border-slate-700 text-xs disabled:opacity-40"
                    >
                      {rw}:{rh}
                    </button>
                  ))}
                </div>

                {/* Custom Crop X / Y / Width / Height (%) */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-500">
                      <span>Crop Left</span>
                      <span className="font-mono tabular-nums">{current.cropX}%</span>
                    </div>
                    <input
                      type="range"
                      disabled={!current.imgSrc}
                      min={0}
                      max={85}
                      value={current.cropX}
                      onChange={(e) => {
                        const x = Number(e.target.value);
                        commitState((p) => ({
                          ...p,
                          cropX: x,
                          cropW: Math.max(15, Math.min(p.cropW, 100 - x)),
                        }));
                      }}
                      className="w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-500">
                      <span>Crop Top</span>
                      <span className="font-mono tabular-nums">{current.cropY}%</span>
                    </div>
                    <input
                      type="range"
                      disabled={!current.imgSrc}
                      min={0}
                      max={85}
                      value={current.cropY}
                      onChange={(e) => {
                        const y = Number(e.target.value);
                        commitState((p) => ({
                          ...p,
                          cropY: y,
                          cropH: Math.max(15, Math.min(p.cropH, 100 - y)),
                        }));
                      }}
                      className="w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-500">
                      <span>Crop Width</span>
                      <span className="font-mono tabular-nums">{current.cropW}%</span>
                    </div>
                    <input
                      type="range"
                      disabled={!current.imgSrc}
                      min={15}
                      max={100 - current.cropX}
                      value={current.cropW}
                      onChange={(e) => {
                        const w = Number(e.target.value);
                        commitState((p) => ({ ...p, cropW: Math.min(w, 100 - p.cropX) }));
                      }}
                      className="w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-slate-500">
                      <span>Crop Height</span>
                      <span className="font-mono tabular-nums">{current.cropH}%</span>
                    </div>
                    <input
                      type="range"
                      disabled={!current.imgSrc}
                      min={15}
                      max={100 - current.cropY}
                      value={current.cropH}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        commitState((p) => ({ ...p, cropH: Math.min(h, 100 - p.cropY) }));
                      }}
                      className="w-full"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1">
                    <span className="text-slate-500">Width (px, 0=auto)</span>
                    <input
                      type="number"
                      min={0}
                      max={4096}
                      disabled={!current.imgSrc}
                      value={current.targetWidth}
                      onChange={(e) => {
                        const w = Math.max(0, Number(e.target.value));
                        commitState((p) => {
                          if (lockAspect && w > 0 && naturalSize.w > 0) {
                            const h = Math.round((w / naturalSize.w) * naturalSize.h);
                            return { ...p, targetWidth: w, targetHeight: h };
                          }
                          return { ...p, targetWidth: w };
                        });
                      }}
                      className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Height (px, 0=auto)</span>
                    <input
                      type="number"
                      min={0}
                      max={4096}
                      disabled={!current.imgSrc}
                      value={current.targetHeight}
                      onChange={(e) => {
                        const h = Math.max(0, Number(e.target.value));
                        commitState((p) => {
                          if (lockAspect && h > 0 && naturalSize.h > 0) {
                            const w = Math.round((h / naturalSize.h) * naturalSize.w);
                            return { ...p, targetWidth: w, targetHeight: h };
                          }
                          return { ...p, targetHeight: h };
                        });
                      }}
                      className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lockAspect}
                      onChange={(e) => setLockAspect(e.target.checked)}
                    />
                    <span>Lock Aspect</span>
                  </label>
                  {[
                    { label: '1080×1080', w: 1080, h: 1080 },
                    { label: '1280×720', w: 1280, h: 720 },
                    { label: '1920×1080', w: 1920, h: 1080 },
                  ].map((sz) => (
                    <button
                      key={sz.label}
                      type="button"
                      disabled={!current.imgSrc}
                      onClick={() => commitState((p) => ({ ...p, targetWidth: sz.w, targetHeight: sz.h }))}
                      className="min-h-[36px] px-2.5 rounded border border-slate-200 dark:border-slate-700 font-mono tabular-nums disabled:opacity-40"
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'text' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Text & Watermark Layers
                </h3>
                <button
                  type="button"
                  disabled={!current.imgSrc}
                  onClick={addTextLayer}
                  className="min-h-[36px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium"
                >
                  + Add Text Layer
                </button>
              </div>

              {current.textLayers.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Add text captions, titles, or bilingual EN/UR/AR watermarks anywhere on the image.
                </p>
              ) : (
                <div className="space-y-3 max-h-[320px] overflow-y-auto pe-1">
                  {current.textLayers.map((layer) => (
                    <div
                      key={layer.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={layer.text}
                          onChange={(e) => updateTextLayer(layer.id, { text: e.target.value })}
                          className="flex-1 min-h-[34px] px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                        />
                        <input
                          type="color"
                          aria-label="Text color"
                          value={layer.color}
                          onChange={(e) => updateTextLayer(layer.id, { color: e.target.value })}
                          className="w-9 h-8 rounded border border-slate-200 dark:border-slate-700"
                        />
                        <button
                          type="button"
                          aria-label="Delete text layer"
                          onClick={() =>
                            setPendingConfirm({
                              title: t.common.confirmDelete,
                              message: `Remove text layer "${layer.text || 'Text'}"?`,
                              onConfirm: () => {
                                commitState((p) => ({
                                  ...p,
                                  textLayers: p.textLayers.filter((x) => x.id !== layer.id),
                                }));
                                setPendingConfirm(null);
                              },
                            })
                          }
                          className="min-h-[36px] min-w-[36px] rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <label>
                          <span className="text-slate-500">X ({layer.xPct}%)</span>
                          <input
                            type="range"
                            min={5}
                            max={95}
                            value={layer.xPct}
                            onChange={(e) => updateTextLayer(layer.id, { xPct: Number(e.target.value) })}
                            className="w-full"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500">Y ({layer.yPct}%)</span>
                          <input
                            type="range"
                            min={5}
                            max={95}
                            value={layer.yPct}
                            onChange={(e) => updateTextLayer(layer.id, { yPct: Number(e.target.value) })}
                            className="w-full"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500">Size ({layer.fontSize})</span>
                          <input
                            type="range"
                            min={14}
                            max={120}
                            value={layer.fontSize}
                            onChange={(e) => updateTextLayer(layer.id, { fontSize: Number(e.target.value) })}
                            className="w-full"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500">Opacity ({layer.opacity}%)</span>
                          <input
                            type="range"
                            min={10}
                            max={100}
                            value={layer.opacity}
                            onChange={(e) => updateTextLayer(layer.id, { opacity: Number(e.target.value) })}
                            className="w-full"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={layer.bgBox}
                            onChange={(e) => updateTextLayer(layer.id, { bgBox: e.target.checked })}
                          />
                          <span>Background Scrim</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={layer.shadow}
                            onChange={(e) => updateTextLayer(layer.id, { shadow: e.target.checked })}
                          />
                          <span>Drop Shadow</span>
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Image Sticker / Logo Watermark */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    <span>Logo / Sticker Overlay</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center cursor-pointer">
                      <span>{overlayImgSrc ? 'Change Logo' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const r = new FileReader();
                          r.onload = () => setOverlayImgSrc(String(r.result || ''));
                          r.readAsDataURL(f);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {overlayImgSrc && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: t.common.confirmDelete,
                            message: 'Remove the logo/sticker overlay from the canvas?',
                            onConfirm: () => {
                              setOverlayImgSrc(null);
                              setPendingConfirm(null);
                            },
                          })
                        }
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-red-600"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {/* Built-in Vector Sticker Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {STICKER_PRESETS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      disabled={!current.imgSrc}
                      onClick={() => setOverlayImgSrc(st.dataUrl)}
                      className="min-h-[32px] px-2 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 text-[11px]"
                    >
                      <img src={st.dataUrl} alt={st.label} className="w-4 h-4 object-contain" />
                      <span>{st.label}</span>
                    </button>
                  ))}
                </div>

                {overlayImgSrc && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label>
                      <span>X ({overlayX}%)</span>
                      <input type="range" min={5} max={95} value={overlayX} onChange={(e) => setOverlayX(Number(e.target.value))} className="w-full" />
                    </label>
                    <label>
                      <span>Y ({overlayY}%)</span>
                      <input type="range" min={5} max={95} value={overlayY} onChange={(e) => setOverlayY(Number(e.target.value))} className="w-full" />
                    </label>
                    <label>
                      <span>Scale ({overlayScale}%)</span>
                      <input type="range" min={5} max={70} value={overlayScale} onChange={(e) => setOverlayScale(Number(e.target.value))} className="w-full" />
                    </label>
                    <label>
                      <span>Opacity ({overlayOpacity}%)</span>
                      <input type="range" min={10} max={100} value={overlayOpacity} onChange={(e) => setOverlayOpacity(Number(e.target.value))} className="w-full" />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'bg' && (
            <div className="space-y-5">
              {/* Free Local Smart Chroma Remover */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Local Smart Background Removal (Free)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Best for solid white, studio, or green-screen backgrounds. Converts matching backdrop pixels to transparent PNG alpha.
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-2">
                    <span>Key Color</span>
                    <input
                      type="color"
                      value={chromaColor}
                      onChange={(e) => setChromaColor(e.target.value)}
                      className="w-9 h-8 rounded border border-slate-200 dark:border-slate-700"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!current.imgSrc}
                    onClick={sampleCornerColor}
                    className="min-h-[34px] px-2.5 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                  >
                    Sample Corner Color
                  </button>
                  <button
                    type="button"
                    onClick={() => setChromaColor('#00ff00')}
                    className="min-h-[34px] px-2.5 rounded-md border border-slate-200 dark:border-slate-700"
                  >
                    Green Screen
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label>
                    <span className="flex justify-between">
                      <span>Tolerance</span>
                      <span className="font-mono tabular-nums">{chromaTolerance}</span>
                    </span>
                    <input
                      type="range"
                      min={5}
                      max={120}
                      value={chromaTolerance}
                      onChange={(e) => setChromaTolerance(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                  <label>
                    <span className="flex justify-between">
                      <span>Edge Feather</span>
                      <span className="font-mono tabular-nums">{chromaFeather}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={30}
                      value={chromaFeather}
                      onChange={(e) => setChromaFeather(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!current.imgSrc}
                  onClick={applyLocalChromaRemoval}
                  className="w-full min-h-[40px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium"
                >
                  Apply Transparent Background
                </button>
              </div>

              {/* Neural Remove.bg API */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Neural Background Removal API (Remove.bg)
                  </span>
                  <span className="text-slate-500">
                    {removeBgReady ? 'Configured' : 'Requires REMOVEBG_API_KEY'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!current.imgSrc || aiLoading}
                  onClick={() => void handleRemoveBgApi()}
                  className="w-full min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {aiLoading ? t.common.loading : 'Remove Complex Background via Remove.bg'}
                </button>
              </div>

              {/* Free Gemini Vision OCR & Analysis */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 block">
                  Gemini Vision OCR & Image Inspector (Active Free)
                </span>
                <input
                  type="text"
                  value={visionPrompt}
                  onChange={(e) => setVisionPrompt(e.target.value)}
                  placeholder="Optional question about this image..."
                  className="w-full min-h-[38px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!current.imgSrc || aiLoading}
                    onClick={() => void handleVision('ocr')}
                    className="flex-1 min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                  >
                    <ScanText className="w-3.5 h-3.5" />
                    <span>Extract Text (OCR)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!current.imgSrc || aiLoading}
                    onClick={() => void handleVision('analyze')}
                    className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium"
                  >
                    Analyze Scene
                  </button>
                </div>
                {visionOutput && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 text-xs whitespace-pre-wrap max-h-44 overflow-y-auto">
                    {visionOutput}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-5">
              {/* AI Image Generation */}
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    AI Image Generation
                  </span>
                  <span className="text-slate-500">
                    {aiGenProvider === 'gemini'
                      ? geminiImageReady
                        ? 'Gemini Media Enabled'
                        : 'Requires Paid Key + ENABLE_PAID_GEMINI_MEDIA=true'
                      : aiGenProvider === 'openai'
                        ? openaiImageReady
                          ? 'OpenAI Configured'
                          : 'Requires OPENAI_API_KEY'
                        : customImageReady
                          ? 'Custom API Ready'
                          : 'Requires IMAGE_API_URL + IMAGE_API_KEY'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <select
                    aria-label="Image AI provider"
                    value={aiGenProvider}
                    onChange={(e) => {
                      const p = e.target.value as 'gemini' | 'openai' | 'custom';
                      setAiGenProvider(p);
                      setAiGenModel(
                        p === 'openai'
                          ? 'gpt-image-1'
                          : p === 'custom'
                            ? capabilities?.ai?.imageGeneration?.custom?.models?.[0] || 'gpt-image-1'
                            : 'gemini-3.1-flash-lite-image'
                      );
                    }}
                    className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="gemini">Google Gemini Image</option>
                    <option value="openai">OpenAI GPT-Image-1</option>
                    <option value="custom">Custom REST Image API</option>
                  </select>

                  {aiGenProvider === 'gemini' ? (
                    <select
                      aria-label="Gemini image model"
                      value={aiGenModel}
                      onChange={(e) => setAiGenModel(e.target.value)}
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="gemini-3.1-flash-lite-image">Flash Lite Image</option>
                      <option value="gemini-nano-banana-2.1">Nano Banana 2.1 (1K-4K)</option>
                    </select>
                  ) : (
                    <select
                      aria-label="Aspect ratio"
                      value={aiAspect}
                      onChange={(e) => setAiAspect(e.target.value)}
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="1:1">1:1 Square</option>
                      <option value="16:9">16:9 Landscape</option>
                      <option value="9:16">9:16 Portrait</option>
                    </select>
                  )}
                </div>

                {aiGenProvider === 'gemini' && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <select
                      aria-label="Aspect ratio"
                      value={aiAspect}
                      onChange={(e) => setAiAspect(e.target.value)}
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="1:1">1:1 Square</option>
                      <option value="16:9">16:9 Widescreen</option>
                      <option value="9:16">9:16 Vertical</option>
                      <option value="4:3">4:3 Standard</option>
                      <option value="3:4">3:4 Portrait</option>
                    </select>
                    <select
                      aria-label="Image resolution"
                      value={aiImageSize}
                      disabled={aiGenModel !== 'gemini-nano-banana-2.1'}
                      onChange={(e) => setAiImageSize(e.target.value as '1K' | '2K' | '4K')}
                      className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
                    >
                      <option value="1K">1K Output</option>
                      <option value="2K">2K Output</option>
                      <option value="4K">4K Output</option>
                    </select>
                  </div>
                )}

                <textarea
                  rows={3}
                  value={aiGenPrompt}
                  onChange={(e) => setAiGenPrompt(e.target.value)}
                  placeholder="Describe the image you want to create..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!aiGenPrompt.trim() || aiLoading}
                    onClick={() => void handleEnhancePrompt()}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-40 inline-flex items-center gap-1.5"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Enhance Prompt (Free)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!aiGenPrompt.trim() || aiLoading}
                    onClick={() => void handleGenerateAiImage()}
                    className="flex-1 min-h-[38px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium"
                  >
                    {aiLoading ? t.common.loading : 'Generate AI Image'}
                  </button>
                </div>
              </div>

              {/* AI Image Editing with Text Instructions */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    AI Text-Guided Image Editing
                  </span>
                  <span className="text-slate-500">
                    {geminiImageReady ? 'Ready' : 'Paid API Key Required'}
                  </span>
                </div>
                <textarea
                  rows={2}
                  value={aiEditInstruction}
                  onChange={(e) => setAiEditInstruction(e.target.value)}
                  placeholder="Instruction for current canvas image (e.g. Change sky to golden sunset)..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <button
                  type="button"
                  disabled={!current.imgSrc || !aiEditInstruction.trim() || aiLoading}
                  onClick={() => void handleAiEditImage()}
                  className="w-full min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {aiLoading ? t.common.loading : 'Apply AI Text Edit to Current Image'}
                </button>
              </div>

              {authToken && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Saved AI Image History ({aiHistory.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadAiHistory()}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      Refresh
                    </button>
                  </div>
                  {aiHistory.length === 0 ? (
                    <p className="text-xs text-slate-400">No cloud AI images generated on this account yet.</p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {aiHistory.map((item) => (
                        <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-slate-800 dark:text-slate-200">{item.prompt}</p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {item.provider} · {item.aspect_ratio} · {new Date(item.created_at).toLocaleDateString()}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.result_url && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (/^(https?:\/\/|data:image\/)/i.test(item.result_url)) {
                                    loadDataUrlIntoEditor(item.result_url, true);
                                  } else {
                                    setErrorMsg('Blocked unsupported image URL scheme.');
                                  }
                                }}
                                className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                Load
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={t.common.delete}
                              onClick={() =>
                                setPendingConfirm({
                                  title: t.common.confirmDelete,
                                  message: `Delete AI image record "${item.prompt.slice(0, 48)}"?`,
                                  onConfirm: () => {
                                    setPendingConfirm(null);
                                    void fetch(`/api/studio/history/${encodeURIComponent(item.id)}`, {
                                      method: 'DELETE',
                                      headers: { Authorization: `Bearer ${authToken}` },
                                    }).then(() => loadAiHistory());
                                  },
                                })
                              }
                              className="min-h-[30px] min-w-[30px] flex items-center justify-center text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || t.common.confirmDelete}
        message={pendingConfirm?.message || ''}
        confirmLabel={t.common.confirm}
        cancelLabel={t.common.cancel}
        onConfirm={() => pendingConfirm?.onConfirm()}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
