import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCode2,
  Globe,
  Laptop,
  Loader2,
  Lock,
  Paintbrush,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang } from '../types/nexora';
import {
  compileBuilderPreviewHtml,
  importZipToBuilderFiles,
  type BuilderFile,
} from '../utils/builderRuntime';
import { ConfirmModal } from './ConfirmModal';

export type WebsiteCategory = 'landing' | 'business' | 'dashboard' | 'form' | 'educational';
export type WebsiteStack = 'html-css-js' | 'react-ts';
export type WebsiteDesignStyle = 'modern-clean' | 'editorial' | 'dark-tech' | 'heritage-rtl';

export interface WebsiteProject {
  id: string;
  name: string;
  category: WebsiteCategory;
  stack: WebsiteStack;
  siteLang: Lang;
  designStyle: WebsiteDesignStyle;
  description: string;
  entryFile: string;
  files: BuilderFile[];
  lockedPaths: string[];
  manualEditedPaths: string[];
  updatedAt: number;
}

interface WebsiteBuilderProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

const STORAGE_WEBSITE_KEY = 'nexora_website_projects_v1';

interface WebsitePresetBlueprint {
  category: WebsiteCategory;
  ¶»§q«^