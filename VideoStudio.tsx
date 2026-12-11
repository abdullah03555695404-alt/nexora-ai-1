import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  Crop,
  Download,
  Film,
  FlipHorizontal,
  FlipVertical,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Sparkles,
  Subtitles,
  Trash2,
  Type as TypeIcon,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import type { TranslationPack } from '../../i18n/translations';
import type { Lang } from '../../types/nexora';
import {
  extractAudioWithFFmpeg,
  isMobileBrowser,
  parseSrtSubtitles,
  resetFFmpegInstance,
  runVideoPipeline,
  type ImageOverlaySpec,
  type SubtitleCue,
  type TextOverlaySpec,
  type VideoClipSpec,
  type VideoExportOptions,
} from '../../utils/ffmpegEngine';
import {
  deleteVideoProject,
  listSavedVideoProjects,
  saveVideoProject,
  type SavedVideoProject,
} from '../../utils/mediaProjectStore';
import { STICKER_PRESETS, stickerPresetToPngFile } from '../../utils/stickerPresets';
import { ConfirmModal } from '../ConfirmModal';

interface VideoStudioProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

interface ClipItem extends VideoClipSpec {
  objectUrl: string;
}

interface StudioCapabilities {
  ai?: {
    promptEnhancer?: { ready: boolean };
    visionOcr?: { ready: boolean };
    videoGeneration?: {
      gemini?: { ready: boolean; envRequired: string };
      runway?: { ready: boolean; envRequired: string };
      replicate?: { ready: boolean; envRequired: string };
      custom?: { ready: boolean; envRequired: string };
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function probeVideoDuration(url: string): Promise<{ duration: number; corrupt: boolean }> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    const done = (duration: number, corrupt: boolean) => {
      v.removeAttribute('src');
      resolve({
        duration: Number.isFinite(duration) && duration > 0 ? duration : 5,
        corrupt,
      });
    };
    const timer = setTimeout(() => done(5, false), 4000);
    v.onloadedmetadata = () => {
      clearTimeout(timer);
      done(v.duration, false);
    };
    v.onerror = () => {
      clearTimeout(timer);
      done(0, true);
    };
    v.src = url;
  });
}

export const VideoStudio: React.FC<VideoStudioProps> = ({
  lang,
  t,
  authToken,
  onSaveOutput,
  onUsageChange,
}) => {
  const [tab, setTab] = useState<'timeline' | 'frame' | 'overlays' | 'audio' | 'export' | 'ai'>('timeline');
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [currentTime, setCurrentTime] = useState(0);

  // Global video geometry & color grading
  const [aspectCrop, setAspectCrop] = useState<VideoExportOptions['aspectCrop']>('original');
  const [resolution, setResolution] = useState<VideoExportOptions['resolution']>('720p');
  const [rotate, setRotate] = useState<VideoExportOptions['rotate']>(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [filter, setFilter] = useState<VideoExportOptions['filter']>('none');
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [transition, setTransition] = useState<VideoExportOptions['transition']>('none');

  // Titles, Subtitles & Logo overlay
  const [textOverlays, setTextOverlays] = useState<TextOverlaySpec[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleCue[]>([]);
  const [imageOverlay, setImageOverlay] = useState<(ImageOverlaySpec & { previewUrl: string; name: string }) | null>(null);

  // Audio controls
  const [audioMode, setAudioMode] = useState<VideoExportOptions['audioMode']>('keep');
  const [masterVolume, setMasterVolume] = useState(100);
  const [bgVolume, setBgVolume] = useState(80);
  const [audioFadeInSec, setAudioFadeInSec] = useState(0);
  const [audioFadeOutSec, setAudioFadeOutSec] = useState(0);
  const [bgAudioFile, setBgAudioFile] = useState<{ file: File | Blob; name: string } | null>(null);
  const [extractedAudio, setExtractedAudio] = useState<{ url: string; ext: 'mp3' | 'wav'; size: number } | null>(null);
  const [extractingAudio, setExtractingAudio] = useState(false);

  // Saved projects (IndexedDB)
  const [activeSavedProjectId, setActiveSavedProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState('NEXORA Video Project');
  const [savedProjects, setSavedProjects] = useState<SavedVideoProject[]>([]);
  const [showSavedProjects, setShowSavedProjects] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  // Export pipeline
  const [exportEngine, setExportEngine] = useState<'ffmpeg' | 'canvas'>('ffmpeg');
  const [exportFormat, setExportFormat] = useState<VideoExportOptions['format']>('mp4');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportedResult, setExportedResult] = useState<{
    url: string;
    mimeType: string;
    ext: string;
    size: number;
  } | null>(null);

  // Frame capture + AI
  const [capturedFrame, setCapturedFrame] = useState<string | null>(null);
  const [frameAnalysis, setFrameAnalysis] = useState('');
  const [capabilities, setCapabilities] = useState<StudioCapabilities | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiProvider, setAiProvider] = useState<'gemini' | 'runway' | 'replicate' | 'custom'>('gemini');
  const [aiAspect, setAiAspect] = useState<'16:9' | '9:16'>('16:9');
  const [aiDuration, setAiDuration] = useState<'5s' | '8s' | '10s'>('5s');
  const [aiRes, setAiRes] = useState<'360p' | '720p' | '1080p'>('720p');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiJobStatus, setAiJobStatus] = useState('');
  const [aiGeneratedVideoUrl, setAiGeneratedVideoUrl] = useState<string | null>(null);
  const [aiHistory, setAiHistory] = useState<MediaHistoryItem[]>([]);

  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const createdUrlsRef = useRef<Set<string>>(new Set());
  const pollTimerRef = useRef<number | null>(null);

  const mobileDevice = useMemo(() => isMobileBrowser(), []);

  const loadAiHistory = useCallback(async () => {
    if (!authToken) {
      setAiHistory([]);
      return;
    }
    try {
      const resp = await fetch('/api/studio/history?kind=video', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (resp.ok) {
        const d = (await resp.json()) as { items?: MediaHistoryItem[] };
        setAiHistory(Array.isArray(d.items) ? d.items : []);
      }
    } catch {
      // Non-critical history fetch
    }
  }, [authToken]);

  useEffect(() => {
    fetch('/api/studio/capabilities')
      .then((r) => (r.ok ? (r.json() as Promise<StudioCapabilities>) : null))
      .then((d) => {
        if (d) setCapabilities(d);
      })
      .catch(() => {});

    void listSavedVideoProjects().then(setSavedProjects);
    void loadAiHistory();

    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      createdUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      createdUrlsRef.current.clear();
    };
  }, [loadAiHistory]);

  const registerUrl = (url: string) => {
    createdUrlsRef.current.add(url);
    return url;
  };

  const activeClip = useMemo(
    () => clips.find((c) => c.id === activeClipId) || clips[0] || null,
    [clips, activeClipId]
  );

  // Sync preview volume & speed whenever activeClip changes
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeClip) return;
    vid.playbackRate = activeClip.speed;
    vid.muted = audioMode === 'mute' || masterVolume === 0;
    vid.volume = Math.min(1, Math.max(0, masterVolume / 100));
  }, [activeClip, audioMode, masterVolume]);

  const addVideoFiles = async (fileList: FileList | File[]) => {
    setErrorMsg('');
    const files = Array.from(fileList).filter((f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi)$/i.test(f.name));
    if (files.length === 0) {
      setErrorMsg('Please select valid video files (MP4, WebM, MOV, MKV).');
      return;
    }

    const added: ClipItem[] = [];
    const failedNames: string[] = [];
    let totalBytes = 0;

    for (const file of files) {
      if (file.size === 0) {
        failedNames.push(file.name);
        continue;
      }
      const objectUrl = registerUrl(URL.createObjectURL(file));
      const probe = await probeVideoDuration(objectUrl);
      if (probe.corrupt) {
        URL.revokeObjectURL(objectUrl);
        createdUrlsRef.current.delete(objectUrl);
        failedNames.push(file.name);
        continue;
      }
      totalBytes += file.size;
      added.push({
        id: crypto.randomUUID(),
        name: file.name,
        file,
        objectUrl,
        duration: probe.duration,
        trimStart: 0,
        trimEnd: probe.duration,
        speed: 1,
      });
    }

    if (failedNames.length > 0) {
      setErrorMsg(
        `Could not decode ${failedNames.join(', ')}. Ensure each file is a valid, uncorrupted MP4, WebM, or MOV video.`
      );
    }
    if (added.length === 0) return;

    setClips((prev) => {
      const next = [...prev, ...added];
      if (!activeClipId && added[0]) setActiveClipId(added[0].id);
      return next;
    });
    if (added[0] && !activeClipId) {
      setActiveClipId(added[0].id);
    }
    if (mobileDevice && totalBytes > 120 * 1024 * 1024) {
      setStatusMsg(
        `Added ${added.length} clip(s). Large file (${formatBytes(totalBytes)}) on mobile: prefer 480p or Fast Canvas WebM export.`
      );
    } else {
      setStatusMsg(`Added ${added.length} video clip${added.length > 1 ? 's' : ''} to timeline.`);
    }
  };

  const loadVideoUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed.startsWith('http')) {
      setErrorMsg('Enter a valid http/https direct MP4 or WebM URL.');
      return;
    }
    setErrorMsg('');
    setStatusMsg('Fetching remote video for editing...');
    try {
      const resp = await fetch(trimmed);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const file = new File([blob], 'remote-video.mp4', { type: blob.type || 'video/mp4' });
      await addVideoFiles([file]);
      setUrlInput('');
    } catch {
      setErrorMsg('Could not fetch remote URL directly (CORS restricted). Download the video and upload it from your device.');
      setStatusMsg('');
    }
  };

  const updateActiveClip = useCallback(
    (patch: Partial<ClipItem>) => {
      if (!activeClip) return;
      setClips((prev) => prev.map((c) => (c.id === activeClip.id ? { ...c, ...patch } : c)));
    },
    [activeClip]
  );

  const splitActiveClipAtPlayhead = () => {
    if (!activeClip) return;
    const vid = videoRef.current;
    const splitPt = vid ? vid.currentTime : (activeClip.trimStart + activeClip.trimEnd) / 2;
    if (splitPt <= activeClip.trimStart + 0.3 || splitPt >= activeClip.trimEnd - 0.3) {
      setErrorMsg('Move the video playhead inside the trimmed region (at least 0.3s from start/end) to split.');
      return;
    }

    const part1: ClipItem = {
      ...activeClip,
      name: `${activeClip.name} (Part 1)`,
      trimEnd: Number(splitPt.toFixed(2)),
    };
    const part2: ClipItem = {
      ...activeClip,
      id: crypto.randomUUID(),
      name: `${activeClip.name} (Part 2)`,
      trimStart: Number(splitPt.toFixed(2)),
    };

    setClips((prev) => {
      const idx = prev.findIndex((c) => c.id === activeClip.id);
      if (idx < 0) return prev;
      const copy = [...prev];
      copy.splice(idx, 1, part1, part2);
      return copy;
    });
    setStatusMsg(`Split clip cleanly at ${splitPt.toFixed(1)}s.`);
  };

  const moveClip = (index: number, delta: -1 | 1) => {
    setClips((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeClip = (id: string) => {
    setClips((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (activeClipId === id) setActiveClipId(next[0]?.id || null);
      return next;
    });
  };

  // Visual CSS preview string matching FFmpeg filter options + color adjustments
  const previewCssFilter = useMemo(() => {
    const parts: string[] = [];
    if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
    if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
    if (saturation !== 100) parts.push(`saturate(${saturation}%)`);
    if (filter === 'grayscale') parts.push('grayscale(100%)');
    else if (filter === 'contrast') parts.push('contrast(122%) brightness(102%)');
    else if (filter === 'vivid') parts.push('saturate(140%) contrast(108%)');
    else if (filter === 'warm') parts.push('saturate(118%) sepia(24%)');
    else if (filter === 'cool') parts.push('saturate(106%) hue-rotate(12deg)');
    else if (filter === 'sepia') parts.push('sepia(80%)');
    return parts.join(' ') || 'none';
  }, [filter, brightness, contrast, saturation]);

  const previewTransform = useMemo(() => {
    const parts: string[] = [];
    if (rotate) parts.push(`rotate(${rotate}deg)`);
    if (flipH) parts.push('scaleX(-1)');
    if (flipV) parts.push('scaleY(-1)');
    return parts.join(' ') || 'none';
  }, [rotate, flipH, flipV]);

  const activeTextCues = useMemo(() => {
    const texts = textOverlays.filter((tItem) => currentTime >= tItem.startSec && currentTime <= tItem.endSec);
    const subs = subtitles.filter((s) => currentTime >= s.startSec && currentTime <= s.endSec);
    return { texts, subs };
  }, [textOverlays, subtitles, currentTime]);

  const captureFrameDataUrl = (): string | null => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = vid.videoWidth;
    c.height = vid.videoHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.filter = previewCssFilter;
    ctx.drawImage(vid, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    setCapturedFrame(url);
    return url;
  };

  const handleInspectFrame = async () => {
    const frame = captureFrameDataUrl();
    if (!frame) return;
    setAiLoading(true);
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/ai/vision', {
        method: 'POST',
        headers,
        body: JSON.stringify({ imageBase64: frame, mimeType: 'image/png', mode: 'frame', lang }),
      });
      const data = (await resp.json()) as { text?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Frame inspection failed.');
      setFrameAnalysis(data.text || '');
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Frame inspection failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleExtractAudio = async (fmt: 'mp3' | 'wav') => {
    if (!activeClip) return;
    setExtractingAudio(true);
    setErrorMsg('');
    setExportStage(`Extracting ${fmt.toUpperCase()} audio...`);
    setExportProgress(10);
    try {
      const result = await extractAudioWithFFmpeg(activeClip.file, fmt, (pct, stage) => {
        setExportProgress(pct);
        setExportStage(stage);
      });
      const url = registerUrl(URL.createObjectURL(result.blob));
      setExtractedAudio({ url, ext: fmt, size: result.blob.size });
      setStatusMsg(`Audio extracted cleanly as ${fmt.toUpperCase()} (${formatBytes(result.blob.size)}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Audio extraction failed.');
    } finally {
      setExtractingAudio(false);
    }
  };

  const runCanvasFallbackWebM = async () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth || !activeClip) {
      throw new Error('Play/load a clip before exporting.');
    }
    setExportProgress(15);
    setExportStage('Recording Canvas WebM clip...');

    const c = document.createElement('canvas');
    c.width = Math.min(1280, vid.videoWidth);
    c.height = Math.round((c.width / vid.videoWidth) * vid.videoHeight);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    const stream = c.captureStream(24);
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(
      (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
    );
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    const start = Math.max(0, activeClip.trimStart);
    const end = Math.max(start + 0.4, activeClip.trimEnd || vid.duration || 5);
    vid.playbackRate = activeClip.speed;
    if (Math.abs(vid.currentTime - start) > 0.08) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1200);
        vid.onseeked = () => {
          clearTimeout(timer);
          resolve();
        };
        vid.currentTime = start;
      });
    }

    recorder.start();
    await vid.play();

    await new Promise<void>((resolve) => {
      let rafId = 0;
      recorder.onstop = () => resolve();
      const tick = () => {
        const pct = Math.min(95, Math.round(15 + ((vid.currentTime - start) / Math.max(0.5, end - start)) * 80));
        setExportProgress(pct);
        if (vid.currentTime >= end || vid.paused || vid.ended) {
          vid.pause();
          recorder.stop();
          cancelAnimationFrame(rafId);
          return;
        }
        ctx.filter = previewCssFilter;
        ctx.drawImage(vid, 0, 0, c.width, c.height);
        rafId = requestAnimationFrame(tick);
      };
      tick();
    });

    const blob = new Blob(chunks, { type: 'video/webm' });
    const url = registerUrl(URL.createObjectURL(blob));
    setExportedResult({ url, mimeType: 'video/webm', ext: 'webm', size: blob.size });
    setExportProgress(100);
    setExportStage('Canvas WebM export complete');
  };

  const handleExportVideo = async () => {
    if (clips.length === 0) return;
    setExporting(true);
    setErrorMsg('');
    setStatusMsg('');
    setExportProgress(2);
    setExportStage('Starting video export...');

    try {
      if (exportEngine === 'canvas') {
        await runCanvasFallbackWebM();
      } else {
        const result = await runVideoPipeline({
          clips,
          format: exportFormat,
          resolution,
          aspectCrop,
          rotate,
          flipH,
          flipV,
          filter,
          brightness,
          contrast,
          saturation,
          transition,
          audioMode,
          masterVolume: masterVolume / 100,
          bgVolume: bgVolume / 100,
          audioFadeInSec,
          audioFadeOutSec,
          bgAudioFile: bgAudioFile?.file || null,
          imageOverlay: imageOverlay
            ? {
                file: imageOverlay.file,
                position: imageOverlay.position,
                scalePct: imageOverlay.scalePct,
                opacity: imageOverlay.opacity,
              }
            : null,
          textOverlays,
          subtitles,
          onProgress: (pct, stage) => {
            setExportProgress(pct);
            setExportStage(stage);
          },
        });
        const url = registerUrl(URL.createObjectURL(result.blob));
        setExportedResult({
          url,
          mimeType: result.mimeType,
          ext: result.extension,
          size: result.blob.size,
        });
      }
      setStatusMsg('Video exported and ready for playback or download.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Video export failed.');
      setExportStage('Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleCancelExport = () => {
    resetFFmpegInstance();
    setExporting(false);
    setExportProgress(0);
    setExportStage('Cancelled & reset FFmpeg engine.');
  };

  const handleEnhanceVideoPrompt = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/studio/prompt-enhance', {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: aiPrompt, medium: 'video', lang }),
      });
      const data = (await resp.json()) as { enhancedPrompt?: string; error?: string };
      if (!resp.ok || !data.enhancedPrompt) throw new Error(data.error || 'Prompt enhance failed.');
      setAiPrompt(data.enhancedPrompt);
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Prompt enhance failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const pollVideoJob = (provider: string, jobId: string) => {
    pollTimerRef.current = window.setTimeout(async () => {
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const resp = await fetch(`/api/studio/video/status/${encodeURIComponent(provider)}/${encodeURIComponent(jobId)}`, {
          headers,
        });
        const data = (await resp.json()) as {
          status?: string;
          videoDataUrl?: string;
          videoUrl?: string;
          error?: string;
        };
        if (data.status === 'completed' && (data.videoDataUrl || data.videoUrl)) {
          setAiGeneratedVideoUrl(data.videoDataUrl || data.videoUrl || null);
          setAiJobStatus('Completed');
          setAiLoading(false);
          onUsageChange();
          void loadAiHistory();
          return;
        }
        if (data.status === 'failed') {
          setErrorMsg(data.error || 'Video generation failed.');
          setAiJobStatus('Failed');
          setAiLoading(false);
          void loadAiHistory();
          return;
        }
        setAiJobStatus(`Rendering (${data.status || 'processing'})...`);
        pollVideoJob(provider, jobId);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Status polling error.');
        setAiLoading(false);
      }
    }, 3500);
  };

  const handleGenerateAiVideo = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setErrorMsg('');
    setAiJobStatus('Submitting video job...');
    setAiGeneratedVideoUrl(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/studio/video/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: aiPrompt,
          provider: aiProvider,
          aspectRatio: aiAspect,
          duration: aiDuration,
          resolution: aiRes,
        }),
      });
      const data = (await resp.json()) as {
        status?: string;
        jobId?: string;
        provider?: string;
        videoDataUrl?: string;
        videoUrl?: string;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (data.status === 'completed' && (data.videoDataUrl || data.videoUrl)) {
        setAiGeneratedVideoUrl(data.videoDataUrl || data.videoUrl || null);
        setAiJobStatus('Completed');
        setAiLoading(false);
        onUsageChange();
        void loadAiHistory();
      } else if (data.jobId && data.provider) {
        setAiJobStatus(`Job queued (${data.jobId.slice(0, 12)})...`);
        pollVideoJob(data.provider, data.jobId);
        void loadAiHistory();
      } else {
        throw new Error('Unexpected AI video response.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI video generation request failed.');
      setAiJobStatus('');
      setAiLoading(false);
    }
  };

  const addTextOverlay = () => {
    const newCue: TextOverlaySpec = {
      id: crypto.randomUUID(),
      text: lang === 'ur' ? 'نیکسورا ویڈیو اسٹوڈیو' : lang === 'ar' ? 'استوديو فيديو نيكسورا' : 'NEXORA Video Title',
      startSec: Number(Math.max(0, currentTime).toFixed(1)),
      endSec: Number(Math.min(activeClip?.duration || 5, currentTime + 3).toFixed(1)),
      position: 'center',
      fontSize: 38,
      color: '#ffffff',
      bgOpacity: 0.65,
    };
    setTextOverlays((p) => [...p, newCue]);
  };

  const addSubtitleCue = () => {
    const start = Number(Math.max(0, currentTime).toFixed(1));
    setSubtitles((p) => [
      ...p,
      {
        id: crypto.randomUUID(),
        startSec: start,
        endSec: Number((start + 2.5).toFixed(1)),
        text: 'Subtitle line here',
      },
    ]);
  };

  const geminiVideoReady = Boolean(capabilities?.ai?.videoGeneration?.gemini?.ready);
  const runwayReady = Boolean(capabilities?.ai?.videoGeneration?.runway?.ready);
  const replicateReady = Boolean(capabilities?.ai?.videoGeneration?.replicate?.ready);
  const customVideoReady = Boolean(capabilities?.ai?.videoGeneration?.custom?.ready);

  const handleSaveVideoProject = async (saveAsCopy = false) => {
    if (clips.length === 0) {
      setErrorMsg('Load at least one video clip before saving a project.');
      return;
    }
    setErrorMsg('');
    try {
      const targetId = !saveAsCopy && activeSavedProjectId ? activeSavedProjectId : crypto.randomUUID();
      const baseName = projectName.trim() || `Video Project ${new Date().toLocaleTimeString()}`;
      const record: SavedVideoProject = {
        id: targetId,
        name: saveAsCopy ? `${baseName} (Copy)` : baseName,
        updatedAt: Date.now(),
        clips: clips.map((c) => ({
          id: c.id,
          name: c.name,
          duration: c.duration,
          trimStart: c.trimStart,
          trimEnd: c.trimEnd,
          speed: c.speed,
          blob: c.file,
        })),
        aspectCrop,
        resolution,
        rotate,
        flipH,
        flipV,
        filter,
        brightness,
        contrast,
        saturation,
        transition,
        audioMode,
        masterVolume,
        bgVolume,
        audioFadeInSec,
        audioFadeOutSec,
        bgAudio: bgAudioFile ? { name: bgAudioFile.name, blob: bgAudioFile.file } : null,
        imageOverlay: imageOverlay
          ? {
              name: imageOverlay.name,
              position: imageOverlay.position,
              scalePct: imageOverlay.scalePct,
              opacity: imageOverlay.opacity,
              blob: imageOverlay.file,
            }
          : null,
        textOverlays,
        subtitles,
      };
      await saveVideoProject(record);
      setActiveSavedProjectId(record.id);
      if (saveAsCopy) setProjectName(record.name);
      setSavedProjects(await listSavedVideoProjects());
      onSaveOutput(
        `Video Project — ${record.name}`,
        JSON.stringify(
          {
            type: 'nexora-video-project-summary',
            id: record.id,
            name: record.name,
            clipCount: record.clips.length,
            aspectCrop,
            resolution,
            filter,
            brightness,
            contrast,
            saturation,
            textOverlays,
            subtitles,
          },
          null,
          2
        ),
        'video'
      );
      setStatusMsg(
        saveAsCopy
          ? `Saved copy "${record.name}" locally in browser project store & Files.`
          : `Saved video project "${record.name}" locally in browser project store & Files.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save video project.');
    }
  };

  const handleOpenSavedVideoProject = (proj: SavedVideoProject) => {
    setErrorMsg('');
    const restoredClips: ClipItem[] = proj.clips.map((c) => ({
      id: c.id,
      name: c.name,
      duration: c.duration,
      trimStart: c.trimStart,
      trimEnd: c.trimEnd,
      speed: c.speed,
      file: c.blob,
      objectUrl: registerUrl(URL.createObjectURL(c.blob)),
    }));
    setActiveSavedProjectId(proj.id);
    setClips(restoredClips);
    setActiveClipId(restoredClips[0]?.id || null);
    setProjectName(proj.name);
    setAspectCrop(proj.aspectCrop);
    setResolution(proj.resolution);
    setRotate(proj.rotate);
    setFlipH(proj.flipH);
    setFlipV(proj.flipV);
    setFilter(proj.filter);
    setBrightness(proj.brightness ?? 100);
    setContrast(proj.contrast ?? 100);
    setSaturation(proj.saturation ?? 100);
    setTransition(proj.transition);
    setAudioMode(proj.audioMode);
    setMasterVolume(proj.masterVolume);
    setBgVolume(proj.bgVolume);
    setAudioFadeInSec(proj.audioFadeInSec ?? 0);
    setAudioFadeOutSec(proj.audioFadeOutSec ?? 0);
    setBgAudioFile(proj.bgAudio ? { file: proj.bgAudio.blob, name: proj.bgAudio.name } : null);
    setImageOverlay(
      proj.imageOverlay
        ? {
            file: proj.imageOverlay.blob,
            name: proj.imageOverlay.name,
            previewUrl: registerUrl(URL.createObjectURL(proj.imageOverlay.blob)),
            position: proj.imageOverlay.position,
            scalePct: proj.imageOverlay.scalePct,
            opacity: proj.imageOverlay.opacity,
          }
        : null
    );
    setTextOverlays(proj.textOverlays || []);
    setSubtitles(proj.subtitles || []);
    setShowSavedProjects(false);
    setStatusMsg(`Reopened video project "${proj.name}" (${restoredClips.length} clip(s)).`);
  };

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {[
            { id: 'timeline' as const, label: 'Timeline & Trim', icon: Scissors },
            { id: 'frame' as const, label: 'Crop & Filters', icon: Crop },
            { id: 'overlays' as const, label: 'Text, Subtitles & Logo', icon: Subtitles },
            { id: 'audio' as const, label: 'Audio & Extract', icon: Music },
            { id: 'export' as const, label: 'Export Video', icon: Film },
            { id: 'ai' as const, label: 'AI Video & Inspect', icon: Sparkles },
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
            disabled={clips.length === 0}
            onClick={() => void handleSaveVideoProject(false)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{activeSavedProjectId ? 'Update Project' : 'Save Project'}</span>
          </button>
          {activeSavedProjectId && (
            <button
              type="button"
              disabled={clips.length === 0}
              onClick={() => void handleSaveVideoProject(true)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>{t.common.saveCopy}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSavedProjects((v) => !v)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects ({savedProjects.length})</span>
          </button>
          <label className="min-h-[38px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Video(s)</span>
            <input
              type="file"
              accept="video/*"
              multiple
              onChange={(e) => {
                if (e.target.files?.length) void addVideoFiles(e.target.files);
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
              Saved Video Projects (Reopen with Clips & Timeline)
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
              No saved video projects yet. Load clips and click Save Project.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-52 overflow-y-auto">
              {savedProjects.map((proj) => (
                <div key={proj.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{proj.name}</p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {proj.clips.length} clip(s) · {new Date(proj.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenSavedVideoProject(proj)}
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
                          message: `Delete saved video project "${proj.name}" from browser storage?`,
                          onConfirm: () => {
                            void (async () => {
                              await deleteVideoProject(proj.id);
                              if (activeSavedProjectId === proj.id) setActiveSavedProjectId(null);
                              setSavedProjects(await listSavedVideoProjects());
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

      {mobileDevice && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
          Mobile Browser Notice: FFmpeg.wasm encodes inside browser RAM (~512MB–1GB ceiling on phones). Keep clips under 720p / 2 minutes, or use the Fast Canvas WebM engine for lighter trimming.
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

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Video Monitor & Live Overlays */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="font-mono tabular-nums flex items-center gap-2">
              {activeClip ? (
                <>
                  <span className="truncate max-w-[200px]">{activeClip.name}</span>
                  <span>·</span>
                  <span>
                    {currentTime.toFixed(1)}s / {activeClip.duration.toFixed(1)}s
                  </span>
                </>
              ) : (
                <span>No video loaded</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!activeClip}
                onClick={() => {
                  if (captureFrameDataUrl()) {
                    setStatusMsg('Captured current video frame as PNG.');
                  }
                }}
                className="min-h-[32px] px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Snapshot Frame</span>
              </button>
            </div>
          </div>

          {/* Preview Stage */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files?.length) void addVideoFiles(e.dataTransfer.files);
            }}
            className="relative rounded-lg bg-slate-950 border border-slate-800 overflow-hidden min-h-[320px] flex items-center justify-center"
          >
            {activeClip ? (
              <>
                <video
                  ref={videoRef}
                  src={activeClip.objectUrl}
                  controls
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  style={{
                    filter: previewCssFilter,
                    transform: previewTransform,
                  }}
                  className="w-full max-h-[420px] object-contain"
                />

                {/* Live Logo Overlay Preview */}
                {imageOverlay && (
                  <img
                    src={imageOverlay.previewUrl}
                    alt="Video logo overlay"
                    style={{
                      opacity: imageOverlay.opacity,
                      width: `${imageOverlay.scalePct}%`,
                    }}
                    className={`pointer-events-none absolute object-contain ${
                      imageOverlay.position === 'top-left'
                        ? 'top-3 left-3'
                        : imageOverlay.position === 'top-right'
                          ? 'top-3 right-3'
                          : imageOverlay.position === 'bottom-left'
                            ? 'bottom-12 left-3'
                            : imageOverlay.position === 'center'
                              ? 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2'
                              : 'bottom-12 right-3'
                    }`}
                  />
                )}

                {/* Live Timed Title Overlays Preview */}
                {activeTextCues.texts.map((ov) => (
                  <div
                    key={ov.id}
                    className={`pointer-events-none absolute left-4 right-4 text-center px-3 py-1 rounded ${
                      ov.position === 'top'
                        ? 'top-4'
                        : ov.position === 'center'
                          ? 'top-1/2 -translate-y-1/2'
                          : 'bottom-14'
                    }`}
                  >
                    <span
                      style={{
                        color: ov.color,
                        fontSize: `${Math.max(14, Math.round(ov.fontSize * 0.55))}px`,
                        backgroundColor: ov.bgOpacity > 0 ? `rgba(15,23,42,${ov.bgOpacity})` : 'transparent',
                      }}
                      className="inline-block px-3 py-1 rounded font-semibold"
                    >
                      {ov.text}
                    </span>
                  </div>
                ))}

                {/* Live Subtitles Preview */}
                {activeTextCues.subs.map((sub) => (
                  <div key={sub.id} className="pointer-events-none absolute bottom-12 left-4 right-4 text-center">
                    <span className="inline-block px-3 py-1 rounded bg-slate-900/80 text-white text-xs sm:text-sm font-medium">
                      {sub.text}
                    </span>
                  </div>
                ))}
              </>
            ) : (
              <div className="p-6 text-center space-y-2 max-w-sm">
                <p className="text-sm font-medium text-slate-200">
                  Drag & drop or upload video clips to edit
                </p>
                <p className="text-xs text-slate-400">
                  Trim, split, merge multiple clips, crop, rotate, speed-adjust, overlay bilingual titles/subtitles & logos, mix or extract audio, and export MP4 / WebM / GIF.
                </p>
              </div>
            )}
          </div>

          {/* Direct URL Loader */}
          <div className="flex gap-2">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Or paste direct MP4/WebM URL..."
              className="flex-1 min-h-[38px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => void loadVideoUrl()}
              className="min-h-[38px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Load URL
            </button>
          </div>

          {/* Exported Output Video Player & Download */}
          {exportedResult && (
            <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-800 dark:text-emerald-200">
                  Rendered {exportedResult.ext.toUpperCase()} ({formatBytes(exportedResult.size)})
                </span>
                <a
                  href={exportedResult.url}
                  download={`nexora-video-${Date.now()}.${exportedResult.ext}`}
                  className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Final {exportedResult.ext.toUpperCase()}</span>
                </a>
              </div>
              {exportedResult.ext === 'gif' ? (
                <img src={exportedResult.url} alt="Exported GIF" className="max-h-48 rounded border border-slate-200 dark:border-slate-700" />
              ) : (
                <video src={exportedResult.url} controls className="w-full max-h-52 rounded bg-black" />
              )}
            </div>
          )}
        </div>

        {/* Right Controls Panel */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {tab === 'timeline' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Multi-Clip Timeline ({clips.length})
                </h3>
                <button
                  type="button"
                  disabled={!activeClip}
                  onClick={splitActiveClipAtPlayhead}
                  className="min-h-[34px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Split at Playhead</span>
                </button>
              </div>

              {clips.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Upload one or multiple video clips to trim, split, reorder, and merge them into a single export.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pe-1">
                  {clips.map((c, idx) => (
                    <div
                      key={c.id}
                      className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                        activeClip?.id === c.id
                          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveClipId(c.id)}
                        className="flex-1 text-start min-w-0"
                      >
                        <div className="font-medium truncate text-slate-800 dark:text-slate-100">
                          #{idx + 1} {c.name}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {c.trimStart.toFixed(1)}s–{c.trimEnd.toFixed(1)}s · {c.speed}x
                        </div>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Move clip up"
                          disabled={idx === 0}
                          onClick={() => moveClip(idx, -1)}
                          className="min-h-[36px] min-w-[36px] rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Move clip down"
                          disabled={idx === clips.length - 1}
                          onClick={() => moveClip(idx, 1)}
                          className="min-h-[36px] min-w-[36px] rounded border border-slate-200 dark:border-slate-700 disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Remove clip"
                          onClick={() =>
                            setPendingConfirm({
                              title: t.common.confirmDelete,
                              message: `Remove clip "${c.name}" from the timeline?`,
                              onConfirm: () => {
                                removeClip(c.id);
                                setPendingConfirm(null);
                              },
                            })
                          }
                          className="min-h-[36px] min-w-[36px] rounded border border-slate-200 dark:border-slate-700 text-red-600 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeClip && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Trim Start</span>
                      <span className="font-mono tabular-nums">{activeClip.trimStart.toFixed(1)}s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.5, activeClip.duration)}
                      step={0.1}
                      value={activeClip.trimStart}
                      onChange={(e) =>
                        updateActiveClip({
                          trimStart: Math.min(Number(e.target.value), activeClip.trimEnd - 0.3),
                        })
                      }
                      className="w-full"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Trim End</span>
                      <span className="font-mono tabular-nums">{activeClip.trimEnd.toFixed(1)}s</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={Math.max(1, activeClip.duration)}
                      step={0.1}
                      value={activeClip.trimEnd}
                      onChange={(e) =>
                        updateActiveClip({
                          trimEnd: Math.max(Number(e.target.value), activeClip.trimStart + 0.3),
                        })
                      }
                      className="w-full"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-slate-500">Clip Speed</span>
                      <select
                        value={activeClip.speed}
                        onChange={(e) => updateActiveClip({ speed: Number(e.target.value) })}
                        className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      >
                        {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}x Speed
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-500">Clip Transition</span>
                      <select
                        value={transition}
                        onChange={(e) => setTransition(e.target.value as 'none' | 'fade')}
                        className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      >
                        <option value="none">Direct Cut</option>
                        <option value="fade">Fade In / Fade Out</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'frame' && (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <span className="font-semibold text-slate-700 dark:text-slate-200 block">
                  Aspect Ratio Crop
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(['original', '16:9', '9:16', '1:1', '4:3'] as const).map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspectCrop(ratio)}
                      className={`min-h-[34px] px-3 rounded-lg border ${
                        aspectCrop === ratio
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {ratio === 'original' ? 'Original' : ratio}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="font-semibold text-slate-700 dark:text-slate-200 block">
                  Rotate & Flip
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setRotate((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Rotate ({rotate}°)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipH((v) => !v)}
                    className={`min-h-[36px] px-3 rounded-lg border inline-flex items-center gap-1.5 ${
                      flipH ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30' : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" />
                    <span>Flip H</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipV((v) => !v)}
                    className={`min-h-[36px] px-3 rounded-lg border inline-flex items-center gap-1.5 ${
                      flipV ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30' : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <FlipVertical className="w-3.5 h-3.5" />
                    <span>Flip V</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="font-semibold text-slate-700 dark:text-slate-200 block">
                  Color Filter
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'none' as const, label: 'None' },
                    { id: 'vivid' as const, label: 'Vivid' },
                    { id: 'contrast' as const, label: 'Contrast' },
                    { id: 'warm' as const, label: 'Warm' },
                    { id: 'cool' as const, label: 'Cool' },
                    { id: 'grayscale' as const, label: 'B&W' },
                    { id: 'sepia' as const, label: 'Sepia' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilter(f.id)}
                      className={`min-h-[34px] px-2 rounded-lg border ${
                        filter === f.id
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Brightness, Contrast &amp; Saturation
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBrightness(100);
                      setContrast(100);
                      setSaturation(100);
                    }}
                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Reset Tone
                  </button>
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Brightness</span>
                    <span className="font-mono tabular-nums">{brightness}%</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    value={brightness}
                    onChange={(e) => setBrightness(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Contrast</span>
                    <span className="font-mono tabular-nums">{contrast}%</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    value={contrast}
                    onChange={(e) => setContrast(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Saturation</span>
                    <span className="font-mono tabular-nums">{saturation}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={saturation}
                    onChange={(e) => setSaturation(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'overlays' && (
            <div className="space-y-4 text-xs">
              {/* Timed Titles */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <TypeIcon className="w-3.5 h-3.5" />
                    <span>Text & Title Overlays ({textOverlays.length})</span>
                  </span>
                  <button
                    type="button"
                    onClick={addTextOverlay}
                    className="min-h-[32px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                  >
                    + Add Title
                  </button>
                </div>
                {textOverlays.map((ov) => (
                  <div key={ov.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={ov.text}
                        onChange={(e) =>
                          setTextOverlays((p) => p.map((x) => (x.id === ov.id ? { ...x, text: e.target.value } : x)))
                        }
                        className="flex-1 min-h-[32px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      />
                      <input
                        type="color"
                        value={ov.color}
                        onChange={(e) =>
                          setTextOverlays((p) => p.map((x) => (x.id === ov.id ? { ...x, color: e.target.value } : x)))
                        }
                        className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700"
                      />
                      <button
                        type="button"
                        aria-label="Delete title overlay"
                        onClick={() =>
                          setPendingConfirm({
                            title: t.common.confirmDelete,
                            message: `Delete title overlay "${ov.text || 'Title'}"?`,
                            onConfirm: () => {
                              setTextOverlays((p) => p.filter((x) => x.id !== ov.id));
                              setPendingConfirm(null);
                            },
                          })
                        }
                        className="min-w-[36px] min-h-[36px] rounded border border-slate-200 dark:border-slate-700 text-red-600 flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="number"
                        step="0.5"
                        value={ov.startSec}
                        onChange={(e) =>
                          setTextOverlays((p) =>
                            p.map((x) => (x.id === ov.id ? { ...x, startSec: Math.max(0, Number(e.target.value)) } : x))
                          )
                        }
                        aria-label="Title start second"
                        className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={ov.endSec}
                        onChange={(e) =>
                          setTextOverlays((p) =>
                            p.map((x) => (x.id === ov.id ? { ...x, endSec: Math.max(0.5, Number(e.target.value)) } : x))
                          )
                        }
                        aria-label="Title end second"
                        className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                      />
                      <select
                        value={ov.position}
                        onChange={(e) =>
                          setTextOverlays((p) =>
                            p.map((x) =>
                              x.id === ov.id ? { ...x, position: e.target.value as 'top' | 'center' | 'bottom' } : x
                            )
                          )
                        }
                        className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      >
                        <option value="top">Top</option>
                        <option value="center">Center</option>
                        <option value="bottom">Bottom</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>

              {/* Subtitles / SRT */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Subtitles ({subtitles.length})
                  </span>
                  <div className="flex gap-1.5">
                    <label className="min-h-[30px] px-2.5 rounded border border-slate-200 dark:border-slate-700 inline-flex items-center cursor-pointer">
                      <span>Import .SRT</span>
                      <input
                        type="file"
                        accept=".srt,.txt"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          f.text().then((txt) => {
                            const parsed = parseSrtSubtitles(txt);
                            setSubtitles(parsed);
                            setStatusMsg(`Imported ${parsed.length} subtitle cues.`);
                          });
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={addSubtitleCue}
                      className="min-h-[30px] px-2.5 rounded border border-slate-200 dark:border-slate-700"
                    >
                      + Cue
                    </button>
                  </div>
                </div>
                {subtitles.length > 0 && (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pe-1">
                    {subtitles.map((s) => (
                      <div key={s.id} className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="0.5"
                          value={s.startSec}
                          onChange={(e) =>
                            setSubtitles((p) =>
                              p.map((x) => (x.id === s.id ? { ...x, startSec: Number(e.target.value) } : x))
                            )
                          }
                          className="w-14 min-h-[30px] px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                        />
                        <input
                          type="number"
                          step="0.5"
                          value={s.endSec}
                          onChange={(e) =>
                            setSubtitles((p) =>
                              p.map((x) => (x.id === s.id ? { ...x, endSec: Number(e.target.value) } : x))
                            )
                          }
                          className="w-14 min-h-[30px] px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                        />
                        <input
                          type="text"
                          value={s.text}
                          onChange={(e) =>
                            setSubtitles((p) =>
                              p.map((x) => (x.id === s.id ? { ...x, text: e.target.value } : x))
                            )
                          }
                          className="flex-1 min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                        />
                        <button
                          type="button"
                          aria-label="Delete subtitle cue"
                          onClick={() =>
                            setPendingConfirm({
                              title: t.common.confirmDelete,
                              message: `Delete subtitle cue "${s.text || 'Subtitle'}"?`,
                              onConfirm: () => {
                                setSubtitles((p) => p.filter((x) => x.id !== s.id));
                                setPendingConfirm(null);
                              },
                            })
                          }
                          className="min-w-[36px] min-h-[36px] rounded border border-slate-200 dark:border-slate-700 text-red-600 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Image Logo Overlay */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Image / Watermark Overlay</span>
                  </span>
                  <div className="flex gap-1.5">
                    <label className="min-h-[30px] px-2.5 rounded border border-slate-200 dark:border-slate-700 inline-flex items-center cursor-pointer">
                      <span>{imageOverlay ? 'Change PNG' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const previewUrl = registerUrl(URL.createObjectURL(f));
                          setImageOverlay({
                            file: f,
                            name: f.name,
                            previewUrl,
                            position: 'bottom-right',
                            scalePct: 18,
                            opacity: 0.9,
                          });
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    {imageOverlay && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: t.common.confirmDelete,
                            message: `Remove overlay "${imageOverlay.name}" from the video?`,
                            onConfirm: () => {
                              setImageOverlay(null);
                              setPendingConfirm(null);
                            },
                          })
                        }
                        className="min-h-[36px] px-3 rounded border border-slate-200 dark:border-slate-700 text-red-600"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {STICKER_PRESETS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        void stickerPresetToPngFile(st).then((pngFile) => {
                          const previewUrl = registerUrl(URL.createObjectURL(pngFile));
                          setImageOverlay({
                            file: pngFile,
                            name: `${st.label}.png`,
                            previewUrl,
                            position: 'bottom-right',
                            scalePct: 18,
                            opacity: 0.92,
                          });
                        });
                      }}
                      className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 text-[11px]"
                    >
                      <img src={st.dataUrl} alt={st.label} className="w-3.5 h-3.5 object-contain" />
                      <span>{st.label}</span>
                    </button>
                  ))}
                </div>
                {imageOverlay && (
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={imageOverlay.position}
                      onChange={(e) =>
                        setImageOverlay((p) =>
                          p ? { ...p, position: e.target.value as ImageOverlaySpec['position'] } : null
                        )
                      }
                      className="min-h-[32px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    >
                      <option value="top-left">Top Left</option>
                      <option value="top-right">Top Right</option>
                      <option value="bottom-left">Bottom Left</option>
                      <option value="bottom-right">Bottom Right</option>
                      <option value="center">Center</option>
                    </select>
                    <label>
                      <span className="block text-[11px] text-slate-500">Size {imageOverlay.scalePct}%</span>
                      <input
                        type="range"
                        min={6}
                        max={45}
                        value={imageOverlay.scalePct}
                        onChange={(e) =>
                          setImageOverlay((p) => (p ? { ...p, scalePct: Number(e.target.value) } : null))
                        }
                        className="w-full"
                      />
                    </label>
                    <label>
                      <span className="block text-[11px] text-slate-500">Opacity {Math.round(imageOverlay.opacity * 100)}%</span>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={Math.round(imageOverlay.opacity * 100)}
                        onChange={(e) =>
                          setImageOverlay((p) => (p ? { ...p, opacity: Number(e.target.value) / 100 } : null))
                        }
                        className="w-full"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100 block">
                  Audio Track Mode
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'keep' as const, label: 'Keep Original' },
                    { id: 'mute' as const, label: 'Mute / Remove Audio' },
                    { id: 'replace' as const, label: 'Replace Audio' },
                    { id: 'mix' as const, label: 'Mix BG Music' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAudioMode(m.id)}
                      className={`min-h-[36px] px-2.5 rounded-lg border ${
                        audioMode === m.id
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="block space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5">
                      {audioMode === 'mute' || masterVolume === 0 ? (
                        <VolumeX className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      <span>Master Video Volume</span>
                    </span>
                    <span className="font-mono tabular-nums">{masterVolume}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={masterVolume}
                    onChange={(e) => setMasterVolume(Number(e.target.value))}
                    className="w-full"
                  />
                </label>

                {(audioMode === 'replace' || audioMode === 'mix') && (
                  <div className="space-y-2 p-3 rounded-lg border border-slate-200 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-600 dark:text-slate-300">
                        {bgAudioFile ? bgAudioFile.name : 'No audio track selected'}
                      </span>
                      <label className="min-h-[32px] px-3 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium inline-flex items-center cursor-pointer shrink-0">
                        <span>Upload Audio</span>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) setBgAudioFile({ file: f, name: f.name });
                            e.target.value = '';
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <div className="flex justify-between">
                        <span>Added Audio Volume</span>
                        <span className="font-mono tabular-nums">{bgVolume}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={200}
                        value={bgVolume}
                        onChange={(e) => setBgVolume(Number(e.target.value))}
                        className="w-full"
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Audio Fade In</span>
                      <span className="font-mono tabular-nums">{audioFadeInSec.toFixed(1)}s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={audioFadeInSec}
                      onChange={(e) => setAudioFadeInSec(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Audio Fade Out</span>
                      <span className="font-mono tabular-nums">{audioFadeOutSec.toFixed(1)}s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={audioFadeOutSec}
                      onChange={(e) => setAudioFadeOutSec(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                </div>
              </div>

              {/* Extract Audio from Video */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <span className="font-semibold text-slate-800 dark:text-slate-100 block">
                  Extract Audio from Video
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!activeClip || extractingAudio}
                    onClick={() => void handleExtractAudio('mp3')}
                    className="flex-1 min-h-[38px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium"
                  >
                    Extract MP3
                  </button>
                  <button
                    type="button"
                    disabled={!activeClip || extractingAudio}
                    onClick={() => void handleExtractAudio('wav')}
                    className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 font-medium"
                  >
                    Extract WAV
                  </button>
                </div>
                {extractedAudio && (
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 space-y-2">
                    <audio controls src={extractedAudio.url} className="w-full" />
                    <a
                      href={extractedAudio.url}
                      download={`nexora-audio-${Date.now()}.${extractedAudio.ext}`}
                      className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-medium hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        Download {extractedAudio.ext.toUpperCase()} ({formatBytes(extractedAudio.size)})
                      </span>
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'export' && (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">Export Engine</span>
                  <select
                    value={exportEngine}
                    onChange={(e) => setExportEngine(e.target.value as 'ffmpeg' | 'canvas')}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="ffmpeg">FFmpeg.wasm Full Pipeline (Merge, Audio, Titles, MP4/WebM/GIF)</option>
                    <option value="canvas">Fast Canvas WebM Fallback (Single Clip Lightweight)</option>
                  </select>
                </label>

                {exportEngine === 'ffmpeg' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-slate-500">Output Format</span>
                      <select
                        value={exportFormat}
                        onChange={(e) => setExportFormat(e.target.value as VideoExportOptions['format'])}
                        className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 uppercase"
                      >
                        <option value="mp4">MP4 (H.264 / AAC)</option>
                        <option value="webm">WebM (VP8)</option>
                        <option value="gif">Animated GIF</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-500">Resolution</span>
                      <select
                        value={resolution}
                        onChange={(e) => setResolution(e.target.value as VideoExportOptions['resolution'])}
                        className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                      >
                        <option value="source">Original Size</option>
                        <option value="1080p">1080p Full HD</option>
                        <option value="720p">720p HD (Recommended)</option>
                        <option value="480p">480p Fast Mobile</option>
                        <option value="1080x1920">1080×1920 Reels/Shorts</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>

              {(exporting || exportProgress > 0) && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700 dark:text-slate-200">{exportStage || 'Processing...'}</span>
                    <span className="font-mono tabular-nums font-semibold">{exportProgress}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all duration-200"
                      style={{ width: `${exportProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={clips.length === 0 || exporting}
                  onClick={() => void handleExportVideo()}
                  className="flex-1 min-h-[42px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium inline-flex items-center justify-center gap-2"
                >
                  {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Film className="w-4 h-4" />}
                  <span>{exporting ? 'Exporting Video...' : `Render & Export ${exportFormat.toUpperCase()}`}</span>
                </button>
                {exporting && (
                  <button
                    type="button"
                    onClick={handleCancelExport}
                    className="min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-4 text-xs">
              {/* Free AI Frame Inspector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    <span>AI Frame Inspector (Active Free)</span>
                  </span>
                  <button
                    type="button"
                    disabled={!activeClip || aiLoading}
                    onClick={() => void handleInspectFrame()}
                    className="min-h-[34px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 font-medium"
                  >
                    Inspect Current Frame
                  </button>
                </div>
                {capturedFrame && (
                  <div className="space-y-2">
                    <img
                      src={capturedFrame}
                      alt="Captured video frame"
                      className="max-h-28 rounded border border-slate-200 dark:border-slate-700"
                    />
                    {frameAnalysis && (
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 whitespace-pre-wrap max-h-36 overflow-y-auto">
                        {frameAnalysis}
                        <div className="pt-2">
                          <button
                            type="button"
                            onClick={() => onSaveOutput('Video Frame Inspection', frameAnalysis, 'video')}
                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                          >
                            Save Analysis to Files
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* AI Video Generation Providers */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    AI Video Generation Providers
                  </span>
                  <span className="text-slate-500">
                    {aiProvider === 'gemini'
                      ? geminiVideoReady
                        ? 'Gemini Ready'
                        : 'Requires Paid Key'
                      : aiProvider === 'runway'
                        ? runwayReady
                          ? 'Runway Ready'
                          : 'Requires RUNWAY_API_KEY'
                        : aiProvider === 'replicate'
                          ? replicateReady
                            ? 'Replicate Ready'
                            : 'Requires REPLICATE_API_TOKEN'
                          : customVideoReady
                            ? 'Custom REST Ready'
                            : 'Requires VIDEO_CREATE_URL + VIDEO_API_KEY'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <select
                    aria-label="Video AI provider"
                    value={aiProvider}
                    onChange={(e) => setAiProvider(e.target.value as 'gemini' | 'runway' | 'replicate' | 'custom')}
                    className="min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="gemini">Gemini Omni</option>
                    <option value="runway">Runway Gen-4</option>
                    <option value="replicate">Replicate Wan 2.1</option>
                    <option value="custom">Custom REST Video</option>
                  </select>
                  <select
                    aria-label="Video aspect ratio"
                    value={aiAspect}
                    onChange={(e) => setAiAspect(e.target.value as '16:9' | '9:16')}
                    className="min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="16:9">16:9 Landscape</option>
                    <option value="9:16">9:16 Vertical</option>
                  </select>
                  <select
                    aria-label="Video duration and resolution"
                    value={`${aiDuration}|${aiRes}`}
                    onChange={(e) => {
                      const [d, r] = e.target.value.split('|');
                      setAiDuration(d as '5s' | '8s' | '10s');
                      setAiRes(r as '360p' | '720p' | '1080p');
                    }}
                    className="min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="5s|720p">5s · 720p</option>
                    <option value="8s|720p">8s · 720p</option>
                    <option value="10s|1080p">10s · 1080p</option>
                  </select>
                </div>

                <textarea
                  rows={3}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Describe the AI video scene (camera motion, lighting, subject)..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!aiPrompt.trim() || aiLoading}
                    onClick={() => void handleEnhanceVideoPrompt()}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 font-medium inline-flex items-center gap-1.5"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Enhance Prompt (Free)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!aiPrompt.trim() || aiLoading}
                    onClick={() => void handleGenerateAiVideo()}
                    className="flex-1 min-h-[38px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium"
                  >
                    {aiLoading ? aiJobStatus || t.common.loading : 'Generate AI Video'}
                  </button>
                </div>

                {aiGeneratedVideoUrl && (
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2">
                    <video src={aiGeneratedVideoUrl} controls className="w-full max-h-40 rounded bg-black" />
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await fetch(aiGeneratedVideoUrl);
                        const b = await r.blob();
                        const f = new File([b], `ai-video-${Date.now()}.mp4`, { type: b.type || 'video/mp4' });
                        await addVideoFiles([f]);
                      }}
                      className="min-h-[32px] px-3 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium"
                    >
                      Add AI Clip to Timeline
                    </button>
                  </div>
                )}

                {authToken && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Saved AI Video History ({aiHistory.length})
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
                      <p className="text-slate-400">No cloud AI video jobs logged on this account yet.</p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                        {aiHistory.map((item) => (
                          <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-slate-800 dark:text-slate-200">{item.prompt}</p>
                              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                                {item.provider} · {item.status} · {new Date(item.created_at).toLocaleDateString()}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {item.result_url && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (/^(https?:\/\/|data:video\/)/i.test(item.result_url)) {
                                      setAiGeneratedVideoUrl(item.result_url);
                                    } else {
                                      setErrorMsg('Blocked unsupported video URL scheme.');
                                    }
                                  }}
                                  className="min-h-[28px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                                >
                                  Preview
                                </button>
                              )}
                              <button
                                type="button"
                                aria-label={t.common.delete}
                                onClick={() =>
                                  setPendingConfirm({
                                    title: t.common.confirmDelete,
                                    message: `Delete AI video record "${item.prompt.slice(0, 48)}"?`,
                                    onConfirm: () => {
                                      setPendingConfirm(null);
                                      void fetch(`/api/studio/history/${encodeURIComponent(item.id)}`, {
                                        method: 'DELETE',
                                        headers: { Authorization: `Bearer ${authToken}` },
                                      }).then(() => loadAiHistory());
                                    },
                                  })
                                }
                                className="min-h-[28px] min-w-[28px] flex items-center justify-center text-slate-400 hover:text-red-600"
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
