import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Download,
  Film,
  Loader2,
  MessageSquare,
  Music,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Lang, VaultItem } from '../types/nexora';

export type VideoAspect = '16:9' | '9:16' | '1:1';
export type VideoDuration = '4s' | '6s' | '8s';
export type VideoMotionStyle = 'zoom-in' | 'pan-right' | 'ken-burns' | 'static';
export type VideoTransition = 'crossfade' | 'cut' | 'slide-left';
export type VideoStatus =
  | 'idle'
  | 'preparing'
  | 'queued'
  | 'processing'
  | 'rendering_local'
  | 'completed'
  | 'requires_paid_key'
  | 'failed';

export interface VideoStudioState {
  prompt: string;
  enhancedPrompt: string;
  aspectRatio: VideoAspect;
  duration: VideoDuration;
  motionStyle: VideoMotionStyle;
  referenceDataUrl: string | null;
  status: VideoStatus;
  videoUrl: string | null;
  jobId: string | null;
  provider: string | null;
  noticeMsg: string;
}

export interface VideoGalleryItem {
  id: string;
  url: string;
  prompt: string;
  duration: VideoDuration;
  aspectRatio: VideoAspect;
  motionStyle: VideoMotionStyle;
  timestamp: number;
}

interface UnifiedVideoStudioProps {
  lang: Lang;
  state: VideoStudioState;
  onChange: (next: VideoStudioState) => void;
  errorMsg: string;
  onSendToChat: (payload: { text: string }) => void;
  onSaveToVault: (item: Omit<VaultItem, 'id' | 'createdAt'>) => void;
  onRunPrompt?: (prompt: string) => void;
}

export async function renderLocalMotionWebm(params: {
  prompt: string;
  subtitleText?: string;
  aspectRatio: VideoAspect;
  durationSec: number;
  motionStyle: VideoMotionStyle;
  transition?: VideoTransition;
  referenceDataUrl: string | null;
  slideDataUrls?: string[];
  audioDataUrl?: string | null;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const dims =
    params.aspectRatio === '9:16'
      ? { w: 540, h: 960 }
      : params.aspectRatio === '1:1'
        ? { w: 720, h: 720 }
        : { w: 960, h: 540 };

  const canvas = document.createElement('canvas');
  canvas.width = dims.w;
  canvas.height = dims.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  if (typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas captureStream is not supported in this browser.');
  }

  const rawSlides =
    params.slideDataUrls && params.slideDataUrls.length > 0
      ? params.slideDataUrls
      : params.referenceDataUrl
        ? [params.referenceDataUrl]
        : [];

  const loadedImages: HTMLImageElement[] = [];
  for (const url of rawSlides.slice(0, 6)) {
    const el = await new Promise<HTMLImageElement | null>((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    });
    if (el) loadedImages.push(el);
  }

  const canvasStream = canvas.captureStream(24);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  let audioEl: HTMLAudioElement | null = null;
  if (params.audioDataUrl) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      audioEl = new Audio(params.audioDataUrl);
      audioEl.crossOrigin = 'anonymous';
      audioEl.loop = true;
      const srcNode = audioCtx.createMediaElementSource(audioEl);
      const destNode = audioCtx.createMediaStreamDestination();
      srcNode.connect(destNode);
      tracks.push(...destNode.stream.getAudioTracks());
      await audioEl.play();
    } catch {
      // Proceed silently with video-only stream if browser blocks audio context
    }
  }

  const stream = new MediaStream(tracks);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm')
      ? 'video/webm'
      : '';
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<string>((resolve, reject) => {
    recorder.onstop = () => {
      if (audioEl) {
        audioEl.pause();
        audioEl = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => undefined);
        audioCtx = null;
      }
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      resolve(URL.createObjectURL(blob));
    };
    recorder.onerror = () => reject(new Error('Video recording failed.'));
  });

  const drawMotionImage = (
    im: HTMLImageElement,
    localT: number,
    alpha: number,
    offsetX = 0
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    const baseScale = Math.max(dims.w / im.naturalWidth, dims.h / im.naturalHeight);
    const zoom =
      params.motionStyle === 'zoom-in' || params.motionStyle === 'ken-burns'
        ? 1 + localT * 0.14
        : params.motionStyle === 'static'
          ? 1
          : 1.08;
    const panX =
      params.motionStyle === 'pan-right' || params.motionStyle === 'ken-burns'
        ? (localT - 0.5) * 40
        : 0;
    const dw = im.naturalWidth * baseScale * zoom;
    const dh = im.naturalHeight * baseScale * zoom;
    ctx.drawImage(im, (dims.w - dw) / 2 + panX + offsetX, (dims.h - dh) / 2, dw, dh);
    ctx.restore();
  };

  recorder.start();
  const totalMs = Math.max(2000, Math.min(8000, params.durationSec * 1000));
  const startTs = performance.now();

  await new Promise<void>((resolve) => {
    const drawFrame = (now: number) => {
      const t = Math.min(1, (now - startTs) / totalMs);
      params.onProgress?.(Math.round(t * 100));
      ctx.fillStyle = '#0b1020';
      ctx.fillRect(0, 0, dims.w, dims.h);

      if (loadedImages.length > 0) {
        const slideCount = loadedImages.length;
        const pos = t * slideCount;
        const slideIdx = Math.min(slideCount - 1, Math.floor(pos));
        const slideT = pos - slideIdx;
        const trans = params.transition || 'crossfade';

        if (trans === 'slide-left' && slideIdx + 1 < slideCount && slideT > 0.78) {
          const blend = Math.min(1, Math.max(0, (slideT - 0.78) / 0.22));
          drawMotionImage(loadedImages[slideIdx], slideT, 1, -blend * dims.w);
          drawMotionImage(loadedImages[slideIdx + 1], 0, 1, (1 - blend) * dims.w);
        } else {
          drawMotionImage(loadedImages[slideIdx], slideT, 1);
          if (trans === 'crossfade' && slideIdx + 1 < slideCount && slideT > 0.78) {
            const blend = (slideT - 0.78) / 0.22;
            drawMotionImage(loadedImages[slideIdx + 1], 0, Math.min(1, Math.max(0, blend)));
          }
        }
      } else {
        const grad = ctx.createLinearGradient(0, 0, dims.w, dims.h);
        grad.addColorStop(0, `hsl(${215 + t * 25}, 65%, 20%)`);
        grad.addColorStop(1, `hsl(${250 + t * 20}, 70%, 12%)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, dims.w, dims.h);

        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.beginPath();
        ctx.arc(dims.w * (0.25 + t * 0.5), dims.h * 0.4, dims.w * 0.18, 0, Math.PI * 2);
        ctx.fill();
      }

      const subtitle = (params.subtitleText ?? '').trim() || (params.prompt || 'NEXORA Motion Preview');
      const label = subtitle.slice(0, 74);
      ctx.fillStyle = 'rgba(0,0,0,0.56)';
      ctx.fillRect(0, dims.h - 68, dims.w, 68);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 18px system-ui, "Noto Sans Arabic", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, dims.w / 2, dims.h - 28);

      if (t < 1) {
        requestAnimationFrame(drawFrame);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(drawFrame);
  });

  recorder.stop();
  stream.getTracks().forEach((tr) => tr.stop());
  return stopped;
}

export const UnifiedVideoStudio: React.FC<UnifiedVideoStudioProps> = ({
  lang,
  state,
  onChange,
  errorMsg,
  onSendToChat,
  onSaveToVault,
  onRunPrompt,
}) => {
  const [inStudioPrompt, setInStudioPrompt] = useState(state.prompt || '');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [savedVault, setSavedVault] = useState(false);
  const [renderPct, setRenderPct] = useState(0);
  const [slides, setSlides] = useState<string[]>([]);
  const [transition, setTransition] = useState<VideoTransition>('crossfade');
  const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState('');
  const [subtitleText, setSubtitleText] = useState('');
  const [mediaNotice, setMediaNotice] = useState('');
  const [videoGallery, setVideoGallery] = useState<VideoGalleryItem[]>(() => {
    try {
      const raw = localStorage.getItem('nexora_video_gallery_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(0, 20);
      }
    } catch {
      // Ignore
    }
    return [];
  });

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const prevBlobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!state.videoUrl) return;
    setVideoGallery((prev) => {
      if (prev.some((v) => v.url === state.videoUrl)) return prev;
      const item: VideoGalleryItem = {
        id: crypto.randomUUID(),
        url: state.videoUrl!,
        prompt: (state.enhancedPrompt || state.prompt || 'Motion Video').slice(0, 80),
        duration: state.duration,
        aspectRatio: state.aspectRatio,
        motionStyle: state.motionStyle,
        timestamp: Date.now(),
      };
      const updated = [item, ...prev].slice(0, 20);
      try {
        localStorage.setItem('nexora_video_gallery_v1', JSON.stringify(updated));
      } catch {
        // Ignore
      }
      return updated;
    });
  }, [
    state.videoUrl,
    state.enhancedPrompt,
    state.prompt,
    state.duration,
    state.aspectRatio,
    state.motionStyle,
  ]);

  useEffect(() => {
    const prev = prevBlobUrlRef.current;
    if (prev && prev !== state.videoUrl && prev.startsWith('blob:')) {
      URL.revokeObjectURL(prev);
    }
    prevBlobUrlRef.current = state.videoUrl;
  }, [state.videoUrl]);

  useEffect(() => {
    return () => {
      if (prevBlobUrlRef.current && prevBlobUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(prevBlobUrlRef.current);
      }
    };
  }, []);

  const handleRefUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setMediaNotice('');
    const rawFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (rawFiles.length === 0) return;
    const files = rawFiles.filter((f) => f.type.startsWith('image/') && f.size <= 12 * 1024 * 1024);
    if (files.length === 0) {
      setMediaNotice('Only image files under 12 MB can be added as storyboard frames.');
      return;
    }

    const urls = await Promise.all(
      files.slice(0, 6).map(
        (file) =>
          new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.readAsDataURL(file);
          })
      )
    );
    const valid = urls.filter(Boolean);
    if (valid.length === 0) return;

    setSlides((prev) => {
      const merged = [...prev, ...valid].slice(0, 6);
      onChange({ ...state, referenceDataUrl: merged[0] || null });
      return merged;
    });
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setMediaNotice('');
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      setMediaNotice('Please choose a valid audio file (MP3, WAV, OGG, M4A).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setMediaNotice('Audio track must be under 15 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setAudioDataUrl(String(reader.result || ''));
      setAudioName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const activeSlides = slides.length > 0 ? slides : state.referenceDataUrl ? [state.referenceDataUrl] : [];

  const moveSlide = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= activeSlides.length) return;
    const reordered = [...activeSlides];
    const [picked] = reordered.splice(index, 1);
    reordered.splice(target, 0, picked);
    setSlides(reordered);
    onChange({ ...state, referenceDataUrl: reordered[0] || null });
  };

  const handleRenderLocalPreview = async () => {
    try {
      setRenderPct(0);
      setMediaNotice('');
      onChange({ ...state, status: 'rendering_local', provider: 'local-webm', noticeMsg: '' });
      const durationNum = parseInt(state.duration, 10) || 4;
      const url = await renderLocalMotionWebm({
        prompt: state.enhancedPrompt || state.prompt || 'NEXORA Motion Scene',
        subtitleText,
        aspectRatio: state.aspectRatio,
        durationSec: durationNum,
        motionStyle: state.motionStyle,
        transition,
        referenceDataUrl: state.referenceDataUrl,
        slideDataUrls: activeSlides,
        audioDataUrl,
        onProgress: setRenderPct,
      });
      onChange({
        ...state,
        status: 'completed',
        provider: 'local-webm',
        videoUrl: url,
        noticeMsg:
          lang === 'ur'
            ? 'براؤزر موشن ویڈیو (WebM) تیار ہے۔'
            : lang === 'ar'
              ? 'فيديو الحركة (WebM) جاهز للمعاينة والتنزيل.'
              : 'Browser WebM motion video rendered and ready for preview/download.',
      });
    } catch (err) {
      onChange({
        ...state,
        status: 'failed',
        noticeMsg: err instanceof Error ? err.message : 'Unable to render local preview.',
      });
    }
  };

  const statusText: Record<VideoStatus, string> = {
    idle: lang === 'ur' ? 'تیار' : lang === 'ar' ? 'جاهز' : 'Ready',
    preparing: lang === 'ur' ? 'سین تیار ہو رہا ہے...' : lang === 'ar' ? 'جارٍ تحضير المشهد...' : 'Preparing scene...',
    queued: lang === 'ur' ? 'قطار میں...' : lang === 'ar' ? 'في قائمة الانتظار...' : 'Queued...',
    processing: lang === 'ur' ? 'ویڈیو بن رہی ہے...' : lang === 'ar' ? 'جارٍ إنشاء الفيديو...' : 'Generating AI video...',
    rendering_local:
      lang === 'ur'
        ? `موشن ویڈیو رینڈر ہو رہی ہے (${renderPct}%)`
        : lang === 'ar'
          ? `جارٍ تصيير الفيديو (${renderPct}%)`
          : `Rendering motion WebM (${renderPct}%)`,
    completed: lang === 'ur' ? 'ویڈیو تیار ہے' : lang === 'ar' ? 'اكتمل الإنشاء' : 'Completed',
    requires_paid_key:
      lang === 'ur'
        ? 'اسٹوری بورڈ تیار · کلاؤڈ ویڈیو کے لیے بلڈ کی درکار'
        : lang === 'ar'
          ? 'السيناريو جاهز · يتطلب مفتاح API مدفوع للفيديو السحابي'
          : 'Storyboard Ready · Billed Cloud Key Required',
    failed: lang === 'ur' ? 'خرابی آئی' : lang === 'ar' ? 'فشل الإنشاء' : 'Failed',
  };

  const busy =
    state.status === 'preparing' ||
    state.status === 'queued' ||
    state.status === 'processing' ||
    state.status === 'rendering_local';

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-4">
      <div className="max-w-[820px] mx-auto w-full py-4 space-y-3">
        {/* Settings Header */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <h2 dir="auto" className="text-sm sm:text-base font-bold">
                {lang === 'ur' ? 'ویڈیو اسٹوڈیو' : lang === 'ar' ? 'استوديو الفيديو' : 'Video Studio'}
              </h2>
              <span className="text-[11px] px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)]">
                {state.videoUrl && state.provider && state.provider !== 'local-webm'
                  ? `Cloud AI (${state.provider})`
                  : state.videoUrl
                    ? 'Local Motion Video (WebM)'
                    : state.enhancedPrompt
                      ? 'AI Storyboard Script'
                      : 'Local WebM Renderer'}
              </span>
              <span className="text-xs text-[var(--muted)] truncate">
                {statusText[state.status]}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <select
                aria-label="Video Aspect Ratio"
                value={state.aspectRatio}
                onChange={(e) => onChange({ ...state, aspectRatio: e.target.value as VideoAspect })}
                className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                <option value="16:9">16:9</option>
                <option value="9:16">9:16</option>
                <option value="1:1">1:1</option>
              </select>

              <select
                aria-label="Video Duration"
                value={state.duration}
                onChange={(e) => onChange({ ...state, duration: e.target.value as VideoDuration })}
                className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                <option value="4s">4s</option>
                <option value="6s">6s</option>
                <option value="8s">8s</option>
              </select>

              <select
                aria-label="Motion Style"
                value={state.motionStyle}
                onChange={(e) =>
                  onChange({ ...state, motionStyle: e.target.value as VideoMotionStyle })
                }
                className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                <option value="ken-burns">Ken Burns</option>
                <option value="zoom-in">Zoom In</option>
                <option value="pan-right">Pan Right</option>
                <option value="static">Title Card</option>
              </select>

              <select
                aria-label="Slide Transition"
                value={transition}
                onChange={(e) => setTransition(e.target.value as VideoTransition)}
                className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                <option value="crossfade">Crossfade</option>
                <option value="slide-left">Slide Left</option>
                <option value="cut">Hard Cut</option>
              </select>
            </div>
          </div>

          {/* Direct In-Studio Scene Prompt & Storyboard Bar */}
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
                    ? 'ویڈیو کا سین اور کیمرہ حرکت لکھیں (مثلاً "ڈرون ویو مارگلہ پہاڑ، طلوعِ آفتاب")...'
                    : lang === 'ar'
                      ? 'صف مشهد الفيديو وحركة الكاميرا المطلوب توليدها...'
                      : 'Describe scene & camera motion (e.g. "Cinematic drone sweep over mountain ridge at sunrise")...'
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
                <Film className="w-3.5 h-3.5" />
              )}
              <span>
                {lang === 'ur'
                  ? 'سین تیار کریں'
                  : lang === 'ar'
                    ? 'توليد المشهد'
                    : 'Generate Storyboard'}
              </span>
            </button>
          </div>

          {/* Optional Multi-Slide Storyboard, Audio Mix & Subtitle Row */}
          <div className="space-y-2.5 pt-2 border-t border-[var(--border)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <input
                  ref={refInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(ev) => void handleRefUpload(ev)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => refInputRef.current?.click()}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {activeSlides.length > 0 ? <Plus className="w-3.5 h-3.5" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>
                    {lang === 'ur'
                      ? `فریم شامل کریں (${activeSlides.length}/6)`
                      : lang === 'ar'
                        ? `إضافة إطارات (${activeSlides.length}/6)`
                        : `Frames (${activeSlides.length}/6)`}
                  </span>
                </button>

                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleAudioUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Music className="w-3.5 h-3.5" />
                  <span className="truncate max-w-[130px]">
                    {audioName ||
                      (lang === 'ur'
                        ? 'آڈیو ٹریک'
                        : lang === 'ar'
                          ? 'مقطع صوتي'
                          : 'Audio Track')}
                  </span>
                </button>
                {audioDataUrl && (
                  <button
                    type="button"
                    aria-label="Remove audio track"
                    onClick={() => {
                      setAudioDataUrl(null);
                      setAudioName('');
                    }}
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRenderLocalPreview()}
                className="min-h-[36px] px-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:opacity-90 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {lang === 'ur'
                    ? 'لوکل موشن ویڈیو بنائیں'
                    : lang === 'ar'
                      ? 'إنشاء فيديو حركة محلي'
                      : 'Render Motion WebM'}
                </span>
              </button>
            </div>

            {activeSlides.length > 0 && (
              <div className="flex items-center gap-2.5 overflow-x-auto pb-1 pt-1">
                {activeSlides.map((src, idx) => (
                  <div key={idx} className="relative shrink-0 flex flex-col items-center gap-1">
                    <div className="relative">
                      <img
                        src={src}
                        alt={`Slide ${idx + 1}`}
                        className="w-14 h-14 rounded-lg object-cover border border-[var(--border)]"
                      />
                      <span className="absolute bottom-0.5 start-0.5 px-1 rounded bg-black/70 text-white text-[9px] font-semibold">
                        #{idx + 1}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove slide ${idx + 1}`}
                        onClick={() => {
                          const nextSlides = activeSlides.filter((_, sIdx) => sIdx !== idx);
                          setSlides(nextSlides);
                          onChange({ ...state, referenceDataUrl: nextSlides[0] || null });
                        }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center text-[10px] cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                    {activeSlides.length > 1 && (
                      <div className="flex items-center gap-1" dir="ltr">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`Move slide ${idx + 1} earlier`}
                          onClick={() => moveSlide(idx, -1)}
                          className="w-6 h-5 rounded border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-35 text-[10px] cursor-pointer"
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeSlides.length - 1}
                          aria-label={`Move slide ${idx + 1} later`}
                          onClick={() => moveSlide(idx, 1)}
                          className="w-6 h-5 rounded border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-35 text-[10px] cursor-pointer"
                        >
                          →
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <input
              type="text"
              dir="auto"
              value={subtitleText}
              onChange={(e) => setSubtitleText(e.target.value)}
              placeholder={
                lang === 'ur'
                  ? 'اختیاری سب ٹائٹل / نیچے کی تحریر (WebM ویڈیو کے لیے)...'
                  : lang === 'ar'
                    ? 'ترجمة أو نص سفلي اختياري للفيديو...'
                    : 'Optional subtitle overlay for rendered WebM video...'
              }
              className="w-full min-h-[36px] px-3 text-xs rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
            />
          </div>
        </div>

        {/* Recent Video Gallery */}
        {videoGallery.length > 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                {lang === 'ur'
                  ? 'حالیہ ویڈیوز'
                  : lang === 'ar'
                    ? 'معرض الفيديوهات'
                    : 'Recent Video Renders'}{' '}
                ({videoGallery.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  setVideoGallery([]);
                  localStorage.removeItem('nexora_video_gallery_v1');
                }}
                className="text-[11px] text-[var(--muted)] hover:text-red-500 cursor-pointer"
              >
                {lang === 'ur' ? 'صاف کریں' : lang === 'ar' ? 'مسح المعرض' : 'Clear History'}
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {videoGallery.map((item) => (
                <div
                  key={item.id}
                  className="relative shrink-0 group rounded-xl border border-[var(--border)] p-2 bg-[var(--surface-2)] flex flex-col gap-1 w-44 cursor-pointer"
                  onClick={() => {
                    onChange({
                      ...state,
                      videoUrl: item.url,
                      prompt: item.prompt,
                      duration: item.duration,
                      aspectRatio: item.aspectRatio,
                      motionStyle: item.motionStyle,
                      status: 'completed',
                    });
                  }}
                >
                  <div className="flex items-center justify-between text-[10px] text-[var(--muted)]">
                    <span className="font-semibold uppercase">{item.duration}</span>
                    <span>{item.aspectRatio}</span>
                  </div>
                  <p className="text-xs font-medium truncate" dir="auto">
                    {item.prompt}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-[var(--accent)] font-semibold inline-flex items-center gap-0.5">
                      <Play className="w-3 h-3" /> Play
                    </span>
                    <button
                      type="button"
                      aria-label="Delete video"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = videoGallery.filter((v) => v.id !== item.id);
                        setVideoGallery(next);
                        localStorage.setItem('nexora_video_gallery_v1', JSON.stringify(next));
                      }}
                      className="p-1 rounded text-[var(--muted)] hover:text-red-500"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(errorMsg || mediaNotice) && (
          <div dir="auto" className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500">
            {mediaNotice || errorMsg}
          </div>
        )}

        {busy && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />
            <span dir="auto">{statusText[state.status]}</span>
          </div>
        )}

        {/* Storyboard / Prompt Result */}
        {state.enhancedPrompt && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-[var(--accent)]">
                {lang === 'ur'
                  ? 'AI ویڈیو سین و موشن پرامپٹ'
                  : lang === 'ar'
                    ? 'وصف مشهد وحركة الفيديو'
                    : 'AI Video Scene & Motion Prompt'}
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
                      // Clipboard unavailable
                    }
                  }}
                  className="min-h-[32px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedPrompt ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>
                    {copiedPrompt
                      ? lang === 'ur'
                        ? 'کاپی'
                        : lang === 'ar'
                          ? 'تم النسخ'
                          : 'Copied'
                      : lang === 'ur'
                        ? 'کاپی'
                        : lang === 'ar'
                          ? 'نسخ'
                          : 'Copy'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSendToChat({
                      text: `Video Concept (${state.aspectRatio}, ${state.duration}):\n${state.enhancedPrompt}`,
                    })
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-[var(--accent)] text-white text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <MessageSquare className="w-3 h-3" />
                  <span>
                    {lang === 'ur' ? 'چیٹ میں بھیجیں' : lang === 'ar' ? 'إرسال للدردشة' : 'Send to Chat'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSaveToVault({
                      title: state.prompt.slice(0, 40) || 'Video Storyboard',
                      kind: 'video',
                      filename: `video-storyboard-${Date.now()}.txt`,
                      mimeType: 'text/plain',
                      content: state.enhancedPrompt,
                      source: 'Video Studio',
                    });
                    setSavedVault(true);
                    setTimeout(() => setSavedVault(false), 1600);
                  }}
                  className="min-h-[32px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  {savedVault ? <Check className="w-3 h-3 text-emerald-500" /> : <Archive className="w-3 h-3" />}
                  <span>
                    {savedVault
                      ? lang === 'ur'
                        ? 'محفوظ'
                        : lang === 'ar'
                          ? 'تم الحفظ'
                          : 'Saved'
                      : lang === 'ur'
                        ? 'والٹ'
                        : lang === 'ar'
                          ? 'الخزينة'
                          : 'Vault'}
                  </span>
                </button>
              </div>
            </div>
            <p dir="auto" className="text-xs sm:text-sm leading-relaxed">
              {state.enhancedPrompt}
            </p>
            {state.noticeMsg && (
              <p dir="auto" className="text-[11px] text-[var(--muted)]">
                {state.noticeMsg}
              </p>
            )}
          </div>
        )}

        {/* Video Preview Stage */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-3">
          {state.videoUrl ? (
            <>
              <video
                src={state.videoUrl}
                controls
                playsInline
                className="w-full max-h-[400px] rounded-xl bg-black"
              />
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={state.videoUrl}
                  download={`nexora-video-${Date.now()}.webm`}
                  className="min-h-[36px] px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'ur' ? 'ویڈیو ڈاؤن لوڈ' : lang === 'ar' ? 'تنزيل الفيديو' : 'Download Video'}
                  </span>
                </a>
                {state.noticeMsg && (
                  <span dir="auto" className="text-xs text-[var(--muted)]">
                    {state.noticeMsg}
                  </span>
                )}
              </div>
            </>
          ) : (
            <div className="py-12 flex flex-col items-center justify-center text-center space-y-2 text-[var(--muted)]">
              <Film className="w-8 h-8 opacity-60" />
              <p dir="auto" className="text-xs sm:text-sm max-w-sm">
                {lang === 'ur'
                  ? 'نیچے پرامپٹ بار میں سین اور کیمرہ موشن لکھ کر بھیجیں، یا ریفرنس فریم سے لوکل موشن ویڈیو بنائیں۔'
                  : lang === 'ar'
                    ? 'اكتب المشهد وحركة الكاميرا بالأسفل، أو اضغط على إنشاء فيديو حركة محلي.'
                    : 'Describe your scene and camera motion in the bottom prompt bar, or attach a reference frame and click Render Motion WebM.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
