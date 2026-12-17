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
  cropW: numb¶»§q«^