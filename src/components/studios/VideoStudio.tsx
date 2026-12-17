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
    videoGenera¶»§q«^