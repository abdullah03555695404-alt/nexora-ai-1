import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Crop,
  Download,
  Eraser,
  FlipHorizontal,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Redo2,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type { Lang, VaultItem } from '../types/nexora';

export type ImageAspect = '1:1' | '16:9' | '9:16' | '4:3' | '3:4' | '21:9' | '3:2' | '2:3';
export type CropAspect = 'original' | '1:1' | '16:9' | '9:16' | '4:3';
export type ImageStyle =
  | 'Photorealistic'
  | 'Digital Art'
  | 'Illustration'
  | 'UI / Product'
  | 'Cinematic'
  | 'Minimalist'
  | 'Anime / Manga'
  | '3D Render'
  | 'Cyberpunk'
  | 'Watercolor';

export interface ImageGalleryItem {
  id: string;
  url: string;
  prompt: string;
  style: ImageStyle;
  aspectRatio: ImageAspect;
  timestamp: number;
}

export interface ImageStudioState {
  prompt: string;
  enhancedPrompt: string;
  aspectRatio: ImageAspect;
  style: ImageStyle;
  sourceDataUrl: string | null;
  generatedDataUrl: string | null;
  requiresPaidKey: boolean;
  noticeMsg: string;
}

interface UnifiedImageStudioProps {
  lang: Lang;
  state: ImageStudioState;
  onChange: (next: ImageStudioState) => void;
  busy: boolean;
  errorMsg: string;
  onSendToChat: (payload: { text: string; dataUrl?: string }) => void;
  onSaveToVault: (item: Omit<VaultItem, 'id' | 'createdAt'>) => void;
  onRunPrompt?: (prompt: string) => void;
}

const ASPECTS: ImageAspect[] = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9', '3:2', '2:3'];
const STYLES: ImageStyle[] = [
  'Photorealistic',
  'Digital Art',
  'Illustration',
  'UI / Product',
  'Cinematic',
  'Minimalist',
  'Anime / Manga',
  '3D Render',
  'Cyberpunk',
  'Watercolor',
];

const STYLE_PALETTES: Record<ImageStyle, [string, string, string]> = {
  Photorealistic: ['#0f172a', '#1e3a5f', '#e2e8f0'],
  'Digital Art': ['#1e1b4b', '#4338ca', '#f8fafc'],
  Illustration: ['#132a13', '#2d6a4f', '#f0fdf4'],
  'UI / Product': ['#18181b', '#27272a', '#f4f4f5'],
  Cinematic: ['#111827', '#7c2d12', '#fef3c7'],
  Minimalist: ['#f8fafc', '#cbd5e1', '#0f172a'],
  'Anime / Manga': ['#2e1065', '#9333ea', '#fae8ff'],
  '3D Render': ['#09090b', '#2563eb', '#e0e7ff'],
  Cyberpunk: ['#020617', '#d946ef', '#38bdf8'],
  Watercolor: ['#f0fdfa', '#0d9488', '#134e4a'],
};

export function renderLocalPosterDataUrl(params: {
  text: string;
  aspectRatio: ImageAspect;
  style: ImageStyle;
}): string {
  const dims =
    params.aspectRatio === '16:9'
      ? { w: 1280, h: 720 }
      : params.aspectRatio === '9:16'
        ? { w: 720, h: 1280 }
        : params.aspectRatio === '4:3'
          ? { w: 1024, h: 768 }
          : params.aspectRatio === '3:4'
            ? { w: 768, h: 1024 }
            : params.aspectRatio === '21:9'
              ? { w: 1344, h: 576 }
              : params.aspectRatio === '3:2'
                ? { w: 1080, h: 720 }
                : params.aspectRatio === '2:3'
                  ? { w: 720, h: 1080 }
                  : { w: 1024, h: 1024 };

  const canvas = document.createElement('canvas');
  canvas.width = dims.w;
  canvas.height = dims.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const [bgA, bgB, fg] = STYLE_PALETTES[params.style] || STYLE_PALETTES.Photorealistic;
  const grad = ctx.createLinearGradient(0, 0, dims.w, dims.h);
  grad.addColorStop(0, bgA);
  grad.addColorStop(1, bgB);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, dims.w, dims.h);

  // Subtle geometric framing lines
  ctx.strokeStyle = params.style === 'Minimalist' ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, dims.w - 72, dims.h - 72);

  // Typography centered wrap
  const cleanText = (params.text || 'NEXORA Studio Canvas').trim().slice(0, 220);
  const baseFont = Math.round(Math.min(dims.w, dims.h) * 0.048);
  ctx.fillStyle = fg;
  ctx.font = `700 ${baseFont}px system-ui, "Noto Sans Arabic", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxW = dims.w - 140;
  const words = cleanText.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxW && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  const visibleLines = lines.slice(0, 6);
  const lineH = baseFont * 1.45;
  const startY = dims.h / 2 - ((visibleLines.length - 1) * lineH) / 2;
  visibleLines.forEach((line, idx) => {
    ctx.fillText(line, dims.w / 2, startY + idx * lineH);
  });

  ctx.font = `500 ${Math.round(baseFont * 0.42)}px system-ui, sans-serif`;
  ctx.globalAlpha = 0.65;
  ctx.fillText(`${params.style} · ${params.aspectRatio}`, dims.w / 2, dims.h - 68);
  ctx.globalAlpha = 1;

  return canvas.toDataURL('image/png');
}

export type ExportScaleMode = 'fit-960' | 'original' | '1024' | '512' | 'custom';

interface ImageEditSnapshot {
  brightness: number;
  contrast: number;
  saturation: number;
  grayscale: number;
  sepia: number;
  blur: number;
  rotation: number;
  flipH: boolean;
  overlayCaption: string;
  cropAspect: CropAspect;
  chromaRemove: boolean;
  chromaTolerance: number;
  exportScale: ExportScaleMode;
  customWidth: number;
  customHeight: number;
}

const DEFAULT_EDIT: ImageEditSnapshot = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  grayscale: 0,
  sepia: 0,
  blur: 0,
  rotation: 0,
  flipH: false,
  overlayCaption: '',
  cropAspect: 'original',
  chromaRemove: false,
  chromaTolerance: 42,
  exportScale: 'fit-960',
  customWidth: 800,
  customHeight: 800,
};

function cropRatioValue(cropAspect: CropAspect): number | null {
  if (cropAspect === '1:1') return 1;
  if (cropAspect === '16:9') return 16 / 9;
  if (cropAspect === '9:16') return 9 / 16;
  if (cropAspect === '4:3') return 4 / 3;
  return null;
}

function applyCornerChromaRemoval(ctx: CanvasRenderingContext2D, w: number, h: number, tolerance: number) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (const idx of corners) {
    if (data[idx + 3] > 20) {
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      count++;
    }
  }
  if (count === 0) return;
  const bgR = rSum / count;
  const bgG = gSum / count;
  const bgB = bSum / count;
  const softRange = Math.max(8, tolerance * 0.35);

  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - bgR;
    const dg = data[i + 1] - bgG;
    const db = data[i + 2] - bgB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist <= tolerance) {
      data[i + 3] = 0;
    } else if (dist <= tolerance + softRange) {
      const factor = (dist - tolerance) / softRange;
      data[i + 3] = Math.round(data[i + 3] * factor);
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

export const UnifiedImageStudio: React.FC<UnifiedImageStudioProps> = ({
  lang,
  state,
  onChange,
  busy,
  errorMsg,
  onSendToChat,
  onSaveToVault,
  onRunPrompt,
}) => {
  const [inStudioPrompt, setInStudioPrompt] = useState(state.prompt || '');
  const [edit, setEdit] = useState<ImageEditSnapshot>(DEFAULT_EDIT);
  const [history, setHistory] = useState<ImageEditSnapshot[]>([DEFAULT_EDIT]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [exportFormat, setExportFormat] = useState<'image/png' | 'image/jpeg'>('image/png');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [savedVault, setSavedVault] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [localSourceKind, setLocalSourceKind] = useState<'poster' | 'upload'>('upload');
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number } | null>(null);
  const [gallery, setGallery] = useState<ImageGalleryItem[]>(() => {
    try {
      const raw = localStorage.getItem('nexora_image_gallery_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(0, 30);
      }
    } catch {
      // Ignore
    }
    return [];
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const activeImageSrc = state.generatedDataUrl || state.sourceDataUrl;

  useEffect(() => {
    if (!activeImageSrc) return;
    setGallery((prev) => {
      if (prev.some((g) => g.url === activeImageSrc)) return prev;
      const item: ImageGalleryItem = {
        id: crypto.randomUUID(),
        url: activeImageSrc,
        prompt: (state.enhancedPrompt || state.prompt || 'Artwork').slice(0, 80),
        style: state.style,
        aspectRatio: state.aspectRatio,
        timestamp: Date.now(),
      };
      const updated = [item, ...prev].slice(0, 30);
      try {
        localStorage.setItem('nexora_image_gallery_v1', JSON.stringify(updated));
      } catch {
        // Ignore
      }
      return updated;
    });
  }, [activeImageSrc, state.enhancedPrompt, state.prompt, state.style, state.aspectRatio]);

  const commitEdit = (patch: Partial<ImageEditSnapshot>, recordHistory = true) => {
    setEdit((prev) => {
      const next = { ...prev, ...patch };
      if (recordHistory) {
        setHistory((hist) => {
          const sliced = hist.slice(0, historyIndex + 1);
          const updated = [...sliced, next].slice(-15);
          setHistoryIndex(updated.length - 1);
          return updated;
        });
      }
      if (patch.chromaRemove) {
        setExportFormat('image/png');
      }
      return next;
    });
  };

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const handleUndo = () => {
    if (!canUndo) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    setEdit(history[nextIdx]);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setEdit(history[nextIdx]);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeImageSrc) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const targetRatio = cropRatioValue(edit.cropAspect);
      let sx = 0;
      let sy = 0;
      let sWidth = img.naturalWidth;
      let sHeight = img.naturalHeight;

      if (targetRatio) {
        const imgRatio = sWidth / Math.max(1, sHeight);
        if (imgRatio > targetRatio) {
          sWidth = Math.round(sHeight * targetRatio);
          sx = Math.round((img.naturalWidth - sWidth) / 2);
        } else if (imgRatio < targetRatio) {
          sHeight = Math.round(sWidth / targetRatio);
          sy = Math.round((img.naturalHeight - sHeight) / 2);
        }
      }

      const swap = edit.rotation % 180 !== 0;
      const srcW = swap ? sHeight : sWidth;
      const srcH = swap ? sWidth : sHeight;
      let w = srcW;
      let h = srcH;
      if (edit.exportScale === 'custom') {
        w = Math.max(64, Math.min(2048, Math.round(edit.customWidth || 800)));
        h = Math.max(64, Math.min(2048, Math.round(edit.customHeight || 800)));
      } else {
        const maxDim =
          edit.exportScale === 'original'
            ? 2048
            : edit.exportScale === '1024'
              ? 1024
              : edit.exportScale === '512'
                ? 512
                : 960;
        const scale = Math.min(1, maxDim / Math.max(srcW, srcH, 1));
        w = Math.max(1, Math.round(srcW * scale));
        h = Math.max(1, Math.round(srcH * scale));
      }
      canvas.width = w;
      canvas.height = h;
      setCanvasDims({ w, h });
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.filter = `brightness(${edit.brightness}%) contrast(${edit.contrast}%) saturate(${edit.saturation}%) grayscale(${edit.grayscale}%) sepia(${edit.sepia}%) blur(${edit.blur}px)`;
      ctx.translate(w / 2, h / 2);
      ctx.rotate((edit.rotation * Math.PI) / 180);
      ctx.scale(edit.flipH ? -1 : 1, 1);
      const drawW = swap ? h : w;
      const drawH = swap ? w : h;
      ctx.drawImage(img, sx, sy, sWidth, sHeight, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      if (edit.chromaRemove) {
        try {
          applyCornerChromaRemoval(ctx, w, h, edit.chromaTolerance);
        } catch {
          // Ignore tainted canvas security errors if external URL lacks CORS
        }
      }

      const stamp = edit.overlayCaption.trim();
      if (stamp) {
        const barH = Math.max(44, Math.round(h * 0.12));
        ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = '#ffffff';
        ctx.font = `600 ${Math.max(15, Math.round(barH * 0.42))}px system-ui, "Noto Sans Arabic", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stamp.slice(0, 80), w / 2, h - barH / 2);
      }
    };
    img.src = activeImageSrc;
  }, [activeImageSrc, edit]);

  const exportCanvasDataUrl = (fmt: 'image/png' | 'image/jpeg' = exportFormat): string | null => {
    const resolvedFmt = edit.chromaRemove ? 'image/png' : fmt;
    if (canvasRef.current && activeImageSrc) {
      try {
        return canvasRef.current.toDataURL(resolvedFmt, 0.92);
      } catch {
        return activeImageSrc;
      }
    }
    return activeImageSrc;
  };

  const handleDownload = () => {
    const fmt = edit.chromaRemove ? 'image/png' : exportFormat;
    const url = exportCanvasDataUrl(fmt);
    if (!url) return;
    const ext = fmt === 'image/jpeg' ? 'jpg' : 'png';
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-image-${Date.now()}.${ext}`;
    a.click();
  };

  const handleResetFilters = () => {
    commitEdit(DEFAULT_EDIT, true);
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setUploadError('');
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError(
        lang === 'ur'
          ? 'صرف تصویر کی فائلیں (PNG, JPG, WebP, GIF) لوڈ کی جا سکتی ہیں۔'
          : lang === 'ar'
            ? 'يرجى اختيار ملف صورة صالح (PNG أو JPG أو WebP).'
            : 'Please select a valid image file (PNG, JPG, WebP, GIF).'
      );
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setUploadError(
        lang === 'ur'
          ? 'تصویر کا سائز 12 MB سے کم ہونا چاہیے۔'
          : lang === 'ar'
            ? 'يجب أن يكون حجم الصورة أقل من 12 ميجابايت.'
            : 'Image file must be under 12 MB.'
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setLocalSourceKind('upload');
      setEdit(DEFAULT_EDIT);
      setHistory([DEFAULT_EDIT]);
      setHistoryIndex(0);
      onChange({
        ...state,
        sourceDataUrl: dataUrl,
        generatedDataUrl: null,
      });
    };
    reader.onerror = () => {
      setUploadError('Unable to read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleCreateLocalPoster = () => {
    setUploadError('');
    const posterText = state.enhancedPrompt || state.prompt || 'NEXORA AI Visual Studio';
    const posterUrl = renderLocalPosterDataUrl({
      text: posterText,
      aspectRatio: state.aspectRatio,
      style: state.style,
    });
    if (!posterUrl) return;
    setLocalSourceKind('poster');
    setEdit(DEFAULT_EDIT);
    setHistory([DEFAULT_EDIT]);
    setHistoryIndex(0);
    onChange({
      ...state,
      sourceDataUrl: posterUrl,
      generatedDataUrl: null,
    });
  };

  const lbl = {
    title: lang === 'ur' ? 'امیج اسٹوڈیو' : lang === 'ar' ? 'استوديو الصور' : 'Image Studio',
    upload: lang === 'ur' ? 'تصویر لوڈ' : lang === 'ar' ? 'رفع صورة' : 'Upload',
    poster:
      lang === 'ur'
        ? 'لوکل پوسٹر بنائیں'
        : lang === 'ar'
          ? 'إنشاء ملصق محلي'
          : 'Create Canvas Poster',
    hint:
      lang === 'ur'
        ? 'نیچے پرامپٹ بار میں منظر لکھیں، یا تصویر لوڈ کر کے فلٹر، کیپشن اور روٹیشن کے ساتھ ایڈٹ کریں۔'
        : lang === 'ar'
          ? 'اكتب وصف الصورة بالأسفل، أو ارفع صورة لتعديلها بالمرشحات والنص والتدوير.'
          : 'Describe an image below to generate/enhance, or upload/render a local Canvas Poster to edit with filters, caption stamp & rotation.',
    processing:
      lang === 'ur'
        ? 'امیج اسٹوڈیو پروسیسنگ جاری ہے...'
        : lang === 'ar'
          ? 'جارٍ معالجة الصورة...'
          : 'Processing Image Studio request...',
    copy: lang === 'ur' ? 'کاپی' : lang === 'ar' ? 'نسخ' : 'Copy',
    copied: lang === 'ur' ? 'کاپی' : lang === 'ar' ? 'تم النسخ' : 'Copied',
    sendChat: lang === 'ur' ? 'چیٹ میں بھیجیں' : lang === 'ar' ? 'إرسال للدردشة' : 'Send to Chat',
    rotate: lang === 'ur' ? '90° گھمائیں' : lang === 'ar' ? 'تدوير 90°' : 'Rotate 90°',
    flip: lang === 'ur' ? 'پلٹیں' : lang === 'ar' ? 'عكس أفقي' : 'Flip H',
    reset: lang === 'ur' ? 'ری سیٹ' : lang === 'ar' ? 'إعادة ضبط' : 'Reset',
    download: lang === 'ur' ? 'ڈاؤن لوڈ' : lang === 'ar' ? 'تنزيل' : 'Download',
    vault: lang === 'ur' ? 'والٹ' : lang === 'ar' ? 'الخزينة' : 'Save Vault',
    saved: lang === 'ur' ? 'محفوظ' : lang === 'ar' ? 'تم الحفظ' : 'Saved',
  };

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-4">
      <div className="max-w-[820px] mx-auto w-full py-4 space-y-3">
        {/* Settings Header */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <h2 dir="auto" className="text-sm sm:text-base font-bold">
                {lbl.title}
              </h2>
              <span className="text-[11px] px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)]">
                {state.generatedDataUrl
                  ? 'Cloud AI Image'
                  : state.sourceDataUrl
                    ? localSourceKind === 'poster'
                      ? 'Local Canvas Poster'
                      : 'Local Image Editor'
                    : state.requiresPaidKey
                      ? 'Prompt Ready · Cloud AI Locked'
                      : 'Local Canvas Ready'}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Aspect Ratio"
                value={state.aspectRatio}
                onChange={(e) => onChange({ ...state, aspectRatio: e.target.value as ImageAspect })}
                className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                {ASPECTS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>

              <select
                aria-label="Image Style"
                value={state.style}
                onChange={(e) => onChange({ ...state, style: e.target.value as ImageStyle })}
                className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                {STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <input
                ref={uploadRef}
                type="file"
                accept="image/*"
                onChange={handleUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => uploadRef.current?.click()}
                className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{lbl.upload}</span>
              </button>

              <button
                type="button"
                onClick={handleCreateLocalPoster}
                className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{lbl.poster}</span>
              </button>
            </div>
          </div>

          <p dir="auto" className="text-xs text-[var(--muted)]">
            {lbl.hint}
          </p>

          {/* Direct In-Studio Prompt Input & Generator */}
          <div className="pt-2.5 border-t border-[var(--border)] flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <input
                type="text"
                dir="auto"
                value={inStudioPrompt}
                onChange={(e) => setInStudioPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && inStudioPrompt.trim() && !busy) {
                    e.preventDefault();
                    if (onRunPrompt) {
                      onRunPrompt(inStudioPrompt.trim());
                    } else {
                      onChange({ ...state, prompt: inStudioPrompt.trim() });
                    }
                  }
                }}
                placeholder={
                  lang === 'ur'
                    ? 'تصویر کا منظر لکھیں (مثلاً "جدید آرکیٹیکچر، سحر انگیز روشنی، ہائی ڈیٹیل")...'
                    : lang === 'ar'
                      ? 'صف مشهد الصورة المطلوب إنشاؤها أو تعديلها...'
                      : 'Describe the image to generate or enhance (e.g. "Futuristic neon city at dusk")...'
                }
                className="w-full min-h-[38px] px-3 pe-8 text-xs rounded-xl border border-[var(--border)] bg-[var(--surface-2)] focus:outline-none"
              />
              {inStudioPrompt && (
                <button
                  type="button"
                  aria-label="Clear"
                  onClick={() => setInStudioPrompt('')}
                  className="absolute end-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)] text-xs cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={busy || !inStudioPrompt.trim()}
              onClick={() => {
                if (inStudioPrompt.trim()) {
                  if (onRunPrompt) {
                    onRunPrompt(inStudioPrompt.trim());
                  } else {
                    onChange({ ...state, prompt: inStudioPrompt.trim() });
                  }
                }
              }}
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--accent)] hover:opacity-90 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {lang === 'ur'
                  ? 'AI سے بنائیں'
                  : lang === 'ar'
                    ? 'إنشاء بالذكاء'
                    : 'Generate / Enhance'}
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const textToUse =
                  inStudioPrompt.trim() ||
                  state.enhancedPrompt ||
                  state.prompt ||
                  'NEXORA Visual Poster';
                const posterUrl = renderLocalPosterDataUrl({
                  text: textToUse,
                  aspectRatio: state.aspectRatio,
                  style: state.style,
                });
                if (posterUrl) {
                  setLocalSourceKind('poster');
                  setEdit(DEFAULT_EDIT);
                  setHistory([DEFAULT_EDIT]);
                  setHistoryIndex(0);
                  onChange({
                    ...state,
                    prompt: textToUse,
                    sourceDataUrl: posterUrl,
                    generatedDataUrl: null,
                  });
                }
              }}
              className="min-h-[38px] px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>{lbl.poster}</span>
            </button>
          </div>
        </div>

        {/* Creation Gallery History */}
        {gallery.length > 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                {lang === 'ur'
                  ? 'حالیہ تخلیقات'
                  : lang === 'ar'
                    ? 'معرض الصور الأخير'
                    : 'Recent Gallery Creations'}{' '}
                ({gallery.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  setGallery([]);
                  localStorage.removeItem('nexora_image_gallery_v1');
                }}
                className="text-[11px] text-[var(--muted)] hover:text-red-500 cursor-pointer"
              >
                {lang === 'ur' ? 'صاف کریں' : lang === 'ar' ? 'مسح المعرض' : 'Clear Gallery'}
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {gallery.map((item) => (
                <div
                  key={item.id}
                  className="relative shrink-0 group rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--surface-2)] cursor-pointer"
                  onClick={() => {
                    setLocalSourceKind('upload');
                    setEdit(DEFAULT_EDIT);
                    setHistory([DEFAULT_EDIT]);
                    setHistoryIndex(0);
                    onChange({
                      ...state,
                      prompt: item.prompt,
                      style: item.style,
                      aspectRatio: item.aspectRatio,
                      sourceDataUrl: item.url,
                      generatedDataUrl: null,
                    });
                  }}
                >
                  <img src={item.url} alt={item.prompt} className="w-16 h-16 object-cover" />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <span className="text-[10px] text-white font-medium">Load</span>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete image"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = gallery.filter((g) => g.id !== item.id);
                      setGallery(next);
                      localStorage.setItem('nexora_image_gallery_v1', JSON.stringify(next));
                    }}
                    className="absolute top-1 end-1 p-0.5 rounded bg-black/60 text-white hover:bg-red-600 opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {(errorMsg || uploadError) && (
          <div dir="auto" className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500">
            {uploadError || errorMsg}
          </div>
        )}

        {busy && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />
            <span dir="auto">{lbl.processing}</span>
          </div>
        )}

        {/* Enhanced Prompt / Honest Billing Status Card */}
        {state.enhancedPrompt && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--accent)]">
                {state.requiresPaidKey
                  ? lang === 'ur'
                    ? 'AI امیج پرامپٹ تیار (پکسل رینڈرنگ کے لیے بلڈ API کی درکار ہے)'
                    : lang === 'ar'
                      ? 'موجه الصورة جاهز (يتطلب مفتاح API مدفوع للرسم السحابي)'
                      : 'AI Art Prompt Ready (Billed Cloud Key Required for AI Pixels)'
                  : lang === 'ur'
                    ? 'استعمال شدہ پرامپٹ'
                    : lang === 'ar'
                      ? 'الوصف المستخدم'
                      : 'Enhanced Art Prompt'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard?.writeText(state.enhancedPrompt);
                      setCopiedPrompt(true);
                      setTimeout(() => setCopiedPrompt(false), 1500);
                    } catch {
                      // Ignore
                    }
                  }}
                  className="min-h-[32px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedPrompt ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedPrompt ? lbl.copied : lbl.copy}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSendToChat({
                      text: `Image Prompt (${state.aspectRatio}, ${state.style}):\n${state.enhancedPrompt}`,
                      dataUrl: exportCanvasDataUrl() || undefined,
                    })
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-[var(--accent)] text-white text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>{lbl.sendChat}</span>
                </button>
              </div>
            </div>
            <p dir="auto" className="text-xs sm:text-sm leading-relaxed text-[var(--text)]">
              {state.enhancedPrompt}
            </p>
            {state.noticeMsg && (
              <p dir="auto" className="text-[11px] text-[var(--muted)]">
                {state.noticeMsg}
              </p>
            )}
          </div>
        )}

        {/* Canvas Preview & Local Editor Controls */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-3">
          {activeImageSrc ? (
            <>
              <div
                className={`flex justify-center rounded-xl p-2 overflow-hidden ${
                  edit.chromaRemove
                    ? 'bg-[radial-gradient(#94a3b8_1px,transparent_1px)] [background-size:14px_14px] bg-[var(--surface-2)]'
                    : 'bg-[var(--surface-2)]'
                }`}
              >
                <canvas
                  ref={canvasRef}
                  className="max-w-full max-h-[380px] rounded-lg object-contain"
                />
              </div>

              {/* Optional Text Stamp Overlay + Crop / Chroma Row */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-6 space-y-1">
                  <label className="text-xs font-medium text-[var(--muted)] block">
                    {lang === 'ur'
                      ? 'تصویر پر تحریر (Caption Stamp)'
                      : lang === 'ar'
                        ? 'نص توضيحي على الصورة'
                        : 'Optional Caption Overlay'}
                  </label>
                  <input
                    type="text"
                    dir="auto"
                    value={edit.overlayCaption}
                    onChange={(e) => commitEdit({ overlayCaption: e.target.value }, false)}
                    onBlur={() => commitEdit({}, true)}
                    placeholder={
                      lang === 'ur'
                        ? 'تصویر پر لکھنے کے لیے متن درج کریں...'
                        : lang === 'ar'
                          ? 'اكتب نصاً ليظهر أسفل الصورة...'
                          : 'Add caption text to stamp onto image...'
                    }
                    className="w-full min-h-[36px] px-3 text-xs rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
                  />
                </div>

                <div className="sm:col-span-3 space-y-1">
                  <label className="text-xs font-medium text-[var(--muted)] flex items-center gap-1">
                    <Crop className="w-3.5 h-3.5" />
                    <span>{lang === 'ur' ? 'کراپ ریشو' : lang === 'ar' ? 'القص' : 'Crop Aspect'}</span>
                  </label>
                  <select
                    aria-label="Crop Aspect Preset"
                    value={edit.cropAspect}
                    onChange={(e) => commitEdit({ cropAspect: e.target.value as CropAspect }, true)}
                    className="w-full min-h-[36px] px-2.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--surface-2)] font-medium"
                  >
                    <option value="original">Original</option>
                    <option value="1:1">1:1 Square</option>
                    <option value="16:9">16:9 Wide</option>
                    <option value="9:16">9:16 Portrait</option>
                    <option value="4:3">4:3 Classic</option>
                  </select>
                </div>

                <div className="sm:col-span-3 flex items-center">
                  <button
                    type="button"
                    onClick={() => commitEdit({ chromaRemove: !edit.chromaRemove }, true)}
                    className={`w-full min-h-[36px] px-2.5 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      edit.chromaRemove
                        ? 'bg-[var(--accent)] text-white border-transparent'
                        : 'border-[var(--border)] bg-[var(--surface-2)]'
                    }`}
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'ur'
                        ? 'بیک گراؤنڈ ہٹائیں'
                        : lang === 'ar'
                          ? 'إزالة الخلفية'
                          : 'Remove Solid BG'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Resize & Output Dimensions Row */}
              <div className="flex flex-wrap items-end gap-2.5 pt-1">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[var(--muted)] block">
                    {lang === 'ur' ? 'سائز (Resize)' : lang === 'ar' ? 'تغيير الحجم' : 'Output Size'}
                  </label>
                  <select
                    aria-label="Output Resize"
                    value={edit.exportScale}
                    onChange={(e) =>
                      commitEdit({ exportScale: e.target.value as ExportScaleMode }, true)
                    }
                    className="min-h-[34px] px-2.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--surface-2)] font-medium"
                  >
                    <option value="fit-960">Fit 960px (Fast)</option>
                    <option value="1024">Max 1024px</option>
                    <option value="512">Max 512px</option>
                    <option value="original">Original (up to 2048px)</option>
                    <option value="custom">Custom W × H</option>
                  </select>
                </div>
                {edit.exportScale === 'custom' && (
                  <>
                    <label className="text-xs space-y-1">
                      <span className="text-[var(--muted)] block">W (px)</span>
                      <input
                        type="number"
                        min={64}
                        max={2048}
                        value={edit.customWidth}
                        onChange={(e) =>
                          commitEdit({ customWidth: Number(e.target.value) || 800 }, false)
                        }
                        onBlur={() => commitEdit({}, true)}
                        className="w-20 min-h-[34px] px-2 text-xs rounded-lg border border-[var(--border)] bg-[var(--surface-2)] tabular-nums"
                      />
                    </label>
                    <label className="text-xs space-y-1">
                      <span className="text-[var(--muted)] block">H (px)</span>
                      <input
                        type="number"
                        min={64}
                        max={2048}
                        value={edit.customHeight}
                        onChange={(e) =>
                          commitEdit({ customHeight: Number(e.target.value) || 800 }, false)
                        }
                        onBlur={() => commitEdit({}, true)}
                        className="w-20 min-h-[34px] px-2 text-xs rounded-lg border border-[var(--border)] bg-[var(--surface-2)] tabular-nums"
                      />
                    </label>
                  </>
                )}
                {canvasDims && (
                  <span className="text-[11px] text-[var(--muted)] tabular-nums ms-auto pb-1">
                    {canvasDims.w} × {canvasDims.h} px
                  </span>
                )}
              </div>

              {edit.chromaRemove && (
                <label className="text-xs space-y-1 block">
                  <div className="flex justify-between">
                    <span>
                      {lang === 'ur'
                        ? 'کروما حساسیت (BG Tolerance)'
                        : lang === 'ar'
                          ? 'دقة إزالة الخلفية'
                          : 'BG Removal Tolerance (Exports Transparent PNG)'}
                    </span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.chromaTolerance}</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={95}
                    value={edit.chromaTolerance}
                    onChange={(e) => commitEdit({ chromaTolerance: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>
              )}

              {/* Filter Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>{lang === 'ur' ? 'چمک (Brightness)' : lang === 'ar' ? 'السطوع' : 'Brightness'}</span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.brightness}%</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    value={edit.brightness}
                    onChange={(e) => commitEdit({ brightness: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>{lang === 'ur' ? 'تضاد (Contrast)' : lang === 'ar' ? 'التباين' : 'Contrast'}</span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.contrast}%</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    value={edit.contrast}
                    onChange={(e) => commitEdit({ contrast: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>{lang === 'ur' ? 'رنگت (Saturation)' : lang === 'ar' ? 'التشبع' : 'Saturation'}</span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.saturation}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={edit.saturation}
                    onChange={(e) => commitEdit({ saturation: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>{lang === 'ur' ? 'بلیک اینڈ وائٹ' : lang === 'ar' ? 'تدرج رمادي' : 'Grayscale'}</span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.grayscale}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={edit.grayscale}
                    onChange={(e) => commitEdit({ grayscale: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>{lang === 'ur' ? 'سیپیا (Vintage)' : lang === 'ar' ? 'بني كلاسيكي' : 'Sepia'}</span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.sepia}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={edit.sepia}
                    onChange={(e) => commitEdit({ sepia: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>

                <label className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>{lang === 'ur' ? 'دھندلاپن (Blur)' : lang === 'ar' ? 'الضبابية' : 'Blur'}</span>
                    <span className="tabular-nums text-[var(--muted)]">{edit.blur}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    value={edit.blur}
                    onChange={(e) => commitEdit({ blur: Number(e.target.value) }, false)}
                    onMouseUp={() => commitEdit({}, true)}
                    onTouchEnd={() => commitEdit({}, true)}
                    className="w-full"
                  />
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={handleUndo}
                  aria-label="Undo"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-40 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'انڈو' : lang === 'ar' ? 'تراجع' : 'Undo'}</span>
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={handleRedo}
                  aria-label="Redo"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-40 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'ری ڈو' : lang === 'ar' ? 'إعادة' : 'Redo'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => commitEdit({ rotation: (edit.rotation + 90) % 360 }, true)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>{lbl.rotate}</span>
                </button>
                <button
                  type="button"
                  onClick={() => commitEdit({ flipH: !edit.flipH }, true)}
                  className={`min-h-[36px] px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 cursor-pointer ${
                    edit.flipH
                      ? 'bg-[var(--accent)] text-white border-transparent'
                      : 'border-[var(--border)] bg-[var(--surface-2)]'
                  }`}
                >
                  <FlipHorizontal className="w-3.5 h-3.5" />
                  <span>{lbl.flip}</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{lbl.reset}</span>
                </button>

                <select
                  aria-label="Export Format"
                  value={edit.chromaRemove ? 'image/png' : exportFormat}
                  disabled={edit.chromaRemove}
                  onChange={(e) => setExportFormat(e.target.value as 'image/png' | 'image/jpeg')}
                  className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-60 text-xs font-medium"
                >
                  <option value="image/png">PNG</option>
                  <option value="image/jpeg">JPG</option>
                </select>

                <button
                  type="button"
                  onClick={handleDownload}
                  className="min-h-[36px] px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lbl.download}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const url = exportCanvasDataUrl();
                    if (!url) return;
                    onSendToChat({
                      text: state.prompt
                        ? `Image (${state.aspectRatio}, ${state.style}): ${state.prompt}`
                        : 'Image from Image Studio',
                      dataUrl: url,
                    });
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{lbl.sendChat}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fmt = edit.chromaRemove ? 'image/png' : exportFormat;
                    const url = exportCanvasDataUrl(fmt);
                    if (!url) return;
                    const ext = fmt === 'image/jpeg' ? 'jpg' : 'png';
                    onSaveToVault({
                      title: state.prompt.slice(0, 40) || 'Studio Image',
                      kind: 'image',
                      filename: `nexora-image-${Date.now()}.${ext}`,
                      mimeType: fmt,
                      content: url,
                      source: 'Image Studio',
                    });
                    setSavedVault(true);
                    setTimeout(() => setSavedVault(false), 1600);
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {savedVault ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Archive className="w-3.5 h-3.5" />}
                  <span>{savedVault ? lbl.saved : lbl.vault}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="py-10 flex flex-col items-center justify-center text-center space-y-3 text-[var(--muted)]">
              <ImageIcon className="w-8 h-8 opacity-60" />
              <p dir="auto" className="text-xs sm:text-sm max-w-sm">
                {lang === 'ur'
                  ? 'ابھی کوئی تصویر لوڈ نہیں ہے۔ نیچے پرامپٹ لکھیں، تصویر لوڈ کریں، یا پوسٹر کینوس بنائیں۔'
                  : lang === 'ar'
                    ? 'لم يتم تحميل أي صورة بعد. اكتب وصفاً بالأسفل أو ارفع صورة أو أنشئ ملصقاً محلياً.'
                    : 'No image loaded yet. Enter a prompt below, upload a photo, or create a local Canvas Poster.'}
              </p>
              <button
                type="button"
                onClick={handleCreateLocalPoster}
                className="min-h-[36px] px-3.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{lbl.poster}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
