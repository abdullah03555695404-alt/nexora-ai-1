import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Hand,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Radio,
  Save,
  Send,
  Square,
  Trash2,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang } from '../types/nexora';
import { apiFetch } from '../utils/api';
import { ConfirmModal } from './ConfirmModal';

interface VoiceConversationProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

type CallEngine = 'vad' | 'live';
type CallState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'user_speaking'
  | 'processing'
  | 'ai_speaking'
  | 'muted'
  | 'ended';

interface CallTurn {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  audioEngine?: string;
  createdAt: number;
}

const CALL_VOICES = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'];

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i¶»§q«^