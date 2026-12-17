import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { ChatArtifact, ChatMessage, ChatThread, Lang, VaultItem } from '../types/nexora';
import { apiFetch } from '../utils/api';
import { InlineArtifactCard } from './InlineArtifactCard';
import { MarkdownView } from './MarkdownView';

interface ChatWorkspaceProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  activeThread: ChatThread | null;
  streaming: boolean;
  errorMsg: string;
  onDismissError: () => void;
  onUpdateThread: (thread: ChatThread) => void;
  onRegenerate: () => void;
  onOpenArtifactInBuilder?: (artifact: ChatArtifact) => void;
  onSaveToVault?: (item: Omit<VaultItem, 'id' | 'createdAt'>) => void;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  lang,
  t,
  authToken,
  activeThread,
  streaming,
  errorMsg,
  onDismissError,
  onUpdateThread,
  onRegenerate,
  onOpenArtifactInBuilder,
  onSaveToVault,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [savedVaultId, setSavedVaultId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);

  const exportThread ¶»§q«^