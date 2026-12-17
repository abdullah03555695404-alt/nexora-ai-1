import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Code2,
  Download,
  Film,
  Image as ImageIcon,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Pencil,
  Phone,
  Plus,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  User,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { AutonomousTeamWorkspace } from './components/AutonomousTeamWorkspace';
import { ConfirmModal } from './components/ConfirmModal';
import { ProductivityAdmin } from './components/ProductivityAdmin';
import { PromptBar } from './components/PromptBar';
import { StudioModules } from './components/StudioModules';
import {
  UnifiedBuilderWorkspace,
  type BuilderState,
  type BuilderTargetMode,
} from './components/UnifiedBuilderWorkspace';
import {
  UnifiedImageStudio,
  renderLocalPosterDataUrl,
  type ImageStudioState,
} from './components/UnifiedImageStudio';
import {
  UnifiedVideoStudio,
  type VideoStudioState,
} from './components/UnifiedVideoStudio';
import {
  evaluateMathExpression,
  UtilitiesWorkspace,
  type UtilityTab,
} from './components/UtilitiesWorkspace';
import { VoiceConversation } from './components/VoiceConversation';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { TRANSLATIONS } from './i18n/translations';
import type {
  AppMode,
  AttachmentPayload,
  BuilderCloudProject,
  ChatMessage,
  ChatThread,
  Lang,
  NoteEnt¶»§q«^