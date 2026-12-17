import React, { useEffect, useState } from 'react';
import {
  CheckSquare,
  Code2,
  Copy,
  Database,
  Download,
  FileArchive,
  FolderUp,
  HardDrive,
  LogOut,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type {
  ChatThread,
  Lang,
  PlatformStatus,
  SectionId,
  UserProfile,
  WorkspaceItem,
} from '../types/nexora';
import { apiFetch } from '../utils/api';
import { ConfirmModal } from './ConfirmModal';

interface ProductivityAdminProps {
  section: Extract<SectionId, 'notes' | 'files' | 'admin'>;
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  user: UserProfile | null;
  platformStatus: PlatformStatus | null;
  items: WorkspaceItem[];
  threads: ChatThread[];
  onSaveItem: (item: WorkspaceItem) => void;
  onDeleteItem: (id: string) => void;
  onImportBackup: (data: {
    items?: WorkspaceItem[];
    threads?: ChatThread[];
    builderProjects?: unknown[];
    websiteProjects?: unknown[];
  }) => void;
  onAuthSuccess: (token: string | null, user: UserProfile) => void;
  onSignOut: () => void;
  onRefreshStatus: () => void;
}

export const ProductivityAdmin: React.FC<ProductivityAdminProps> = ({
  section,
  lang,
  t,
  authToken,
  user,
  platformStatus,
  items,
  threads,
  onSaveItem,
  onDeleteItem,
  onImportBackup,
  onAuthSuccess,
  onSignOut,
  onRefreshStatus,
}) => {
  // Notes & Tasks state
  const [itemKind, setItemKind] = useState<'¶»§q«^