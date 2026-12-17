import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Calculator,
  Check,
  Copy,
  Download,
  FileText,
  FileUp,
  Loader2,
  Pin,
  Plus,
  Search,
  StickyNote,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Lang, NoteEntry, VaultItem } from '../types/nexora';
import { apiFetch } from '../utils/api';
import { ConfirmModal } from './ConfirmModal';

export type UtilityTab = 'notes' | 'calculator' | 'vault';

interface UtilitiesWorkspaceProps {
  lang: Lang;
  authToken?: string | null;
  activeTab: UtilityTab;
  onTabChange: (tab: UtilityTab) => void;
  notes: NoteEntry[];
  onNotesChange: (next: NoteEntry[]) => void;
  vaultItems: VaultItem[];
  onVaultChange: (next: VaultItem[]) => void;
  calcExpression: string;
  onCalcExpressionChange: (expr: string) => void;
  calcHistory: Array<{ expr: string; result: string }>;
  onEvaluateCalc: (expr: string, angleMode: 'DEG' | 'RAD') => void;
  onClearCalcHistory?: () => void;
  angleMode: 'DEG' | 'RAD';
  onAngleModeChange: (m: 'DEG' | 'RAD') => void;
}

// Safe recursive-descent mathematical expression evaluator (no eval/Function)
export function evaluateMathExpression(raw: string, angleMode: 'DEG' | 'RAD'): string {
  const input = raw
    .replace(/Ã—/g, '*')
    .replace(/Ã·/g, '/')
    .replace(/âˆ’/g, '-')
    .replace(/Ï€/g, `(${Math.PI})`)
    .replace(/\be\b/g, `(${Math.E})`)
    .trim();
  if (!input) return '0';

  type Tok =
    | { type: 'num'; val: number }
    | { type: 'id'; v¶»§q«^