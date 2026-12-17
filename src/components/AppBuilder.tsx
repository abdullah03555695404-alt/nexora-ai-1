import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  Laptop,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Save,
  Search,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Terminal,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang } from '../types/nexora';
import {
  BUILDER_TEMPLATES,
  compileBuilderPreviewHtml,
  formatCodeBasic,
  importZipToBuilderFiles,
  type BuilderFile,
  type BuilderFramework,
  type BuilderProject,
  type PreviewConsoleEntry,
} from '../utils/builderRuntime';
import { ConfirmModal } from './ConfirmModal';

interface AppBuilderProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

const STORAGE_BUILDER_KEY = 'nexora_builder_projects_v1';

function createProjectFromTemplate(templateId = 'react-saas-starter'): BuilderProject {
  const tpl = BUILDER_TEMPLATES.find((x) => x.id === templateId) || BUILDER_TEMPLATES[0];
  return {
    id: crypto.randomUUID(),
    name: tpl.name,
    framework: tpl.framework,
    description: tpl.description,
    entryFile: tpl.entryFile,
    files: tpl.files.map((f) => ({ ...f })),
    updatedAt: Date.now(),
  ¶»§q«^