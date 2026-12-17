import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Square,
  X,
} from 'lucide-react';
import type {
  AppMode,
  AttachmentPayload,
  Lang,
  ProviderInfo,
  ProviderSelectId,
} from '../types/nexora';
import { apiFetch } from '../utils/api';

interface PromptBarProps {
  lang: Lang;
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  value: string;
  onChange: (value: string) => void;
  attachment: AttachmentPayload | null;
  onAttachmentChange: (att: AttachmentPayload | null) => void;
  isGenerating: boolean;
  onSubmit: () => void;
  onStop: () => void;
  authToken: string | null;
  provider?: ProviderSelectId;
  onProviderChange?: (provider: ProviderSelectId) => void;
  providers?: ProviderInfo[];
  model?: string;
  onModelChange?: (model: string) => void;
}

const MODE_LABELS: Record<Lang, Record<AppMode, string>> = {
  en: {
    chat: 'Chat',
    tools: 'AI Tools',
    builder: 'Builder',
    image: 'Image Studio',
    video: 'Video Studio',
    utilities: 'Utilities',
    voice: 'Live Voice / Video',
    admin: 'Account & Admin',
    autonomous: 'Autonomous AI Team',
  },
  ur: {
    chat: 'چیٹ',
    tools: 'AI ٹولز',
    builder: 'بلڈر',
    image: 'امیج اسٹوڈیو',
    video: 'ویڈیو اسٹوڈیو',
    utilities: 'یوٹیلیٹیز',
    voice: 'لائیو وائس و ویڈیو',
    admin: 'اکاؤنٹ و ایڈمن',
    autonomous: 'خ���q�^