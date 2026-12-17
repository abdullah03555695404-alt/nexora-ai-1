import React, { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  Check,
  Cloud,
  CloudUpload,
  Code2,
  Copy,
  Download,
  Eye,
  FilePlus2,
  Globe,
  Laptop,
  Loader2,
  Lock,
  Package,
  RefreshCw,
  Smartphone,
  Tablet,
  Terminal,
  Trash2,
  Unlock,
  Wand2,
} from 'lucide-react';
import type {
  BuilderCloudProject,
  Lang,
  VaultItem,
  WebsiteCloudProject,
} from '../types/nexora';
import {
  BUILDER_TEMPLATES,
  compileBuilderPreviewHtml,
  formatCodeBasic,
  type BuilderFile,
  type BuilderFramework,
  type PreviewConsoleEntry,
} from '../utils/builderRuntime';
import { ConfirmModal } from './ConfirmModal';

export type BuilderTargetMode = 'app' | 'website';
export type WebsiteCategory = 'landing' | 'business' | 'dashboard' | 'form' | 'educational';

export interface BuilderState {
  id?: string;
  projectTarget?: BuilderTargetMode;
  websiteCategory?: WebsiteCategory;
  projectName: string;
  framework: BuilderFramework;
  entryFile: string;
  files: BuilderFile[];
  lockedPaths?: string[];
  summary: string;
}

interface UnifiedBuilderWorkspaceProps {
  lang: Lang;
  state: BuilderState;
  onChange: (next: BuilderState) => void;
  building: boolean;
  errorMsg: string;
  onSaveToVault: (item: Omit<VaultItem, 'id' | 'createdAt'>) => void;
  onFixErrors?: (errorLog: string) => void;
  signedIn?: boolean;
  cloudBuilderProjects?: BuilderCloudProject[];
  cloudWebsiteProjects?: WebsiteCloudProject[];
  onSaveCloudP¶»§q«^