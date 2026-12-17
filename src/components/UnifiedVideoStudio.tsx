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
  onRunPrompt?: (prompt: string) =>¶»§q«^