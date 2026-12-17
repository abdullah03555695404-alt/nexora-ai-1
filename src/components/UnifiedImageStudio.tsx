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

const ASPECTS: ImageAspect[] = ¶»§q«^