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
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, `(${Math.PI})`)
    .replace(/\be\b/g, `(${Math.E})`)
    .trim();
  if (!input) return '0';

  type Tok =
    | { type: 'num'; val: number }
    | { type: 'id'; val: string }
    | { type: 'op'; val: string };

  const tokens: Tok[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < input.length && /[0-9.eE]/.test(input[i])) {
        if ((input[i] === 'e' || input[i] === 'E') && i + 1 < input.length && /[+-]/.test(input[i + 1])) {
          numStr += input[i] + input[i + 1];
          i += 2;
        } else {
          numStr += input[i++];
        }
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new Error('Invalid number');
      tokens.push({ type: 'num', val });
      continue;
    }
    if (/[a-zA-Z√]/.test(ch)) {
      if (ch === '√') {
        tokens.push({ type: 'id', val: 'sqrt' });
        i++;
        continue;
      }
      let id = '';
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) {
        id += input[i++];
      }
      tokens.push({ type: 'id', val: id.toLowerCase() });
      continue;
    }
    if ('+-*/^()%'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected token: ${ch}`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const toRad = (x: number) => (angleMode === 'DEG' ? (x * Math.PI) / 180 : x);

  function parseExpr(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = (consume() as { type: 'op'; val: string }).val;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (
      peek()?.type === 'op' &&
      (peek()!.val === '*' || peek()!.val === '/' || peek()!.val === '%')
    ) {
      const op = (consume() as { type: 'op'; val: string }).val;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        left %= right;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek()!.val === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek()!.val === '-' || peek()!.val === '+')) {
      const op = (consume() as { type: 'op'; val: string }).val;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Incomplete expression');
    if (tok.type === 'num') {
      consume();
      return tok.val;
    }
    if (tok.type === 'op' && tok.val === '(') {
      consume();
      const val = parseExpr();
      const close = consume();
      if (!close || close.type !== 'op' || close.val !== ')') {
        throw new Error('Missing )');
      }
      return val;
    }
    if (tok.type === 'id') {
      consume();
      const fn = tok.val;
      if (fn === 'pi') return Math.PI;
      if (fn === 'e') return Math.E;
      if (peek()?.type !== 'op' || peek()!.val !== '(') {
        throw new Error(`Expected ( after ${fn}`);
      }
      consume();
      const arg = parseExpr();
      const close = consume();
      if (!close || close.type !== 'op' || close.val !== ')') {
        throw new Error('Missing )');
      }
      switch (fn) {
        case 'sin':
          return Math.sin(toRad(arg));
        case 'cos':
          return Math.cos(toRad(arg));
        case 'tan':
          return Math.tan(toRad(arg));
        case 'sqrt':
          if (arg < 0) throw new Error('Negative sqrt');
          return Math.sqrt(arg);
        case 'log':
          if (arg <= 0) throw new Error('Invalid log');
          return Math.log10(arg);
        case 'ln':
          if (arg <= 0) throw new Error('Invalid ln');
          return Math.log(arg);
        case 'abs':
          return Math.abs(arg);
        default:
          throw new Error(`Unknown function: ${fn}`);
      }
    }
    throw new Error('Syntax error');
  }

  const out = parseExpr();
  if (pos < tokens.length) throw new Error('Trailing characters');
  if (!Number.isFinite(out)) throw new Error('Undefined result');
  return String(Number(out.toPrecision(12)));
}

export const UtilitiesWorkspace: React.FC<UtilitiesWorkspaceProps> = ({
  lang,
  authToken = null,
  activeTab,
  onTabChange,
  notes,
  onNotesChange,
  vaultItems,
  onVaultChange,
  calcExpression,
  onCalcExpressionChange,
  calcHistory,
  onEvaluateCalc,
  onClearCalcHistory,
  angleMode,
  onAngleModeChange,
}) => {
  const [selectedNoteId, setSelectedNoteId] = useState<string>(notes[0]?.id || '');
  const [noteQuery, setNoteQuery] = useState('');
  const [vaultQuery, setVaultQuery] = useState('');
  const [vaultKindFilter, setVaultKindFilter] = useState<'all' | 'note' | 'code' | 'image' | 'text'>('all');
  const [calcMemory, setCalcMemory] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('nexora_calc_memory');
      return saved ? Number(saved) || 0 : 0;
    } catch {
      return 0;
    }
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ type: 'note' | 'vault'; id: string } | null>(
    null
  );
  const [previewVaultItem, setPreviewVaultItem] = useState<VaultItem | null>(null);
  const [importStatus, setImportStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [uploadingVaultFile, setUploadingVaultFile] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const vaultUploadInputRef = useRef<HTMLInputElement | null>(null);

  const activeNote = notes.find((n) => n.id === selectedNoteId) || notes[0] || null;

  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    const sorted = [...notes].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt
    );
    if (!q) return sorted;
    return sorted.filter(
      (n) => n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)
    );
  }, [notes, noteQuery]);

  const filteredVault = useMemo(() => {
    const q = vaultQuery.trim().toLowerCase();
    let sorted = [...vaultItems].sort((a, b) => b.createdAt - a.createdAt);
    if (vaultKindFilter !== 'all') {
      sorted = sorted.filter((v) => {
        if (vaultKindFilter === 'note') return v.kind === 'note';
        if (vaultKindFilter === 'code') return v.kind === 'code';
        if (vaultKindFilter === 'image') return v.kind === 'image' || v.kind === 'video';
        if (vaultKindFilter === 'text') return v.kind === 'text';
        return true;
      });
    }
    if (!q) return sorted;
    return sorted.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        v.filename.toLowerCase().includes(q) ||
        v.source.toLowerCase().includes(q)
    );
  }, [vaultItems, vaultQuery, vaultKindFilter]);

  const createNote = () => {
    const note: NoteEntry = {
      id: crypto.randomUUID(),
      title: lang === 'ur' ? 'نیا نوٹ' : lang === 'ar' ? 'ملاحظة جديدة' : 'Untitled Note',
      content: '',
      pinned: false,
      updatedAt: Date.now(),
    };
    onNotesChange([note, ...notes]);
    setSelectedNoteId(note.id);
  };

  const updateActiveNote = (patch: Partial<NoteEntry>) => {
    if (!activeNote) return;
    onNotesChange(
      notes.map((n) => (n.id === activeNote.id ? { ...n, ...patch, updatedAt: Date.now() } : n))
    );
  };

  const saveNoteToVault = (note: NoteEntry) => {
    const entry: VaultItem = {
      id: crypto.randomUUID(),
      title: note.title || 'Note',
      kind: 'note',
      filename: `${(note.title || 'note').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.md`,
      mimeType: 'text/markdown',
      content: `# ${note.title}\n\n${note.content}`,
      source: 'Notes Manager',
      createdAt: Date.now(),
    };
    onVaultChange([entry, ...vaultItems]);
  };

  const downloadVaultItem = (item: VaultItem) => {
    if (item.content.startsWith('data:')) {
      const a = document.createElement('a');
      a.href = item.content;
      a.download = item.filename;
      a.click();
      return;
    }
    const blob = new Blob([item.content], { type: item.mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDirectVaultFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportStatus(null);

    if (file.size > 8 * 1024 * 1024) {
      setImportStatus({
        ok: false,
        msg:
          lang === 'ur'
            ? 'فائل 8 MB سے بڑی نہیں ہونی چاہیے۔'
            : lang === 'ar'
              ? 'يجب أن يكون حجم الملف أقل من 8 ميجابايت.'
              : 'File must be under 8 MB for Vault upload.',
      });
      return;
    }

    const lower = file.name.toLowerCase();
    const isImage = file.type.startsWith('image/');
    const isOffice = lower.endsWith('.docx') || lower.endsWith('.xlsx');
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    const allowedTextExt = /\.(txt|md|csv|json|log|xml|html|css|js|ts|tsx|py)$/i.test(lower);

    if (!isImage && !isOffice && !isPdf && !allowedTextExt && !file.type.startsWith('text/')) {
      setImportStatus({
        ok: false,
        msg: 'Unsupported file type. Upload .txt, .md, .csv, .json, .docx, .xlsx, .pdf, or an image.',
      });
      return;
    }

    setUploadingVaultFile(true);
    try {
      let content = '';
      let kind: VaultItem['kind'] = 'text';
      let mimeType = file.type || 'text/plain';

      if (isImage) {
        if (file.size > 1.4 * 1024 * 1024) {
          throw new Error('Image must be under 1.4 MB to fit inside the 2 MB Vault cloud limit.');
        }
        content = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('Failed to read image file.'));
          r.readAsDataURL(file);
        });
        kind = 'image';
      } else if (isOffice) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('Failed to read Office document.'));
          r.readAsDataURL(file);
        });
        const resp = await apiFetch(
          '/api/documents/parse',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileBase64: dataUrl, fileName: file.name }),
          },
          authToken
        );
        const data = (await resp.json()) as { text?: string; error?: string };
        if (!resp.ok) throw new Error(data.error || `Document parse HTTP ${resp.status}`);
        content = (data.text || '').trim();
        if (!content) throw new Error('No readable text extracted from this document.');
        mimeType = 'text/plain';
      } else if (isPdf) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('Failed to read PDF file.'));
          r.readAsDataURL(file);
        });
        const resp = await apiFetch(
          '/api/ai/vision',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: dataUrl,
              mimeType: 'application/pdf',
              mode: 'ocr',
              lang,
            }),
          },
          authToken
        );
        const data = (await resp.json()) as { text?: string; error?: string };
        if (!resp.ok) throw new Error(data.error || `PDF extraction HTTP ${resp.status}`);
        content = (data.text || '').trim();
        if (!content) throw new Error('No readable text returned from PDF OCR.');
        mimeType = 'text/markdown';
      } else {
        content = (await file.text()).slice(0, 180_000);
      }

      const item: VaultItem = {
        id: crypto.randomUUID(),
        title: file.name,
        kind,
        filename: file.name,
        mimeType,
        content,
        source: isOffice || isPdf ? 'Parsed Upload' : 'Vault Upload',
        createdAt: Date.now(),
      };
      onVaultChange([item, ...vaultItems]);
      setPreviewVaultItem(item);
      setImportStatus({
        ok: true,
        msg:
          lang === 'ur'
            ? `"${file.name}" والٹ میں محفوظ ہو گئی۔`
            : lang === 'ar'
              ? `تم رفع وحفظ "${file.name}" في الخزينة.`
              : `Uploaded and saved "${file.name}" to File Vault.`,
      });
    } catch (err) {
      setImportStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Unable to upload file to Vault.',
      });
    } finally {
      setUploadingVaultFile(false);
    }
  };

  const exportAllVaultJson = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: Date.now(), notes, vaultItems }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-vault-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setImportStatus({
      ok: true,
      msg:
        lang === 'ur'
          ? 'بیک اپ کامیابی سے ڈاؤن لوڈ ہو گیا۔'
          : lang === 'ar'
            ? 'تم تنزيل النسخة الاحتياطية بنجاح.'
            : 'Vault and notes backup downloaded successfully.',
    });
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportStatus(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as {
          notes?: NoteEntry[];
          vaultItems?: VaultItem[];
        };
        if (!Array.isArray(parsed.notes) && !Array.isArray(parsed.vaultItems)) {
          throw new Error('Missing notes or vaultItems arrays');
        }
        let importedCount = 0;
        if (Array.isArray(parsed.notes)) {
          const map = new Map(notes.map((n) => [n.id, n]));
          for (const n of parsed.notes) {
            if (n && typeof n.id === 'string') {
              map.set(n.id, n);
              importedCount++;
            }
          }
          onNotesChange(Array.from(map.values()));
        }
        if (Array.isArray(parsed.vaultItems)) {
          const map = new Map(vaultItems.map((v) => [v.id, v]));
          for (const v of parsed.vaultItems) {
            if (v && typeof v.id === 'string') {
              map.set(v.id, v);
              importedCount++;
            }
          }
          onVaultChange(Array.from(map.values()));
        }
        setImportStatus({
          ok: true,
          msg:
            lang === 'ur'
              ? `${importedCount} آئٹمز کامیابی سے امپورٹ ہو گئے۔`
              : lang === 'ar'
                ? `تم استيراد ${importedCount} عنصر بنجاح.`
                : `Imported ${importedCount} items from backup.`,
        });
      } catch {
        setImportStatus({
          ok: false,
          msg:
            lang === 'ur'
              ? 'غلط JSON بیک اپ فائل ہے۔ براہِ کرم درست NEXORA والٹ JSON منتخب کریں۔'
              : lang === 'ar'
                ? 'ملف JSON غير صالح. يرجى اختيار نسخة احتياطية صالحة.'
                : 'Invalid JSON backup file. Please choose a valid NEXORA Vault JSON export.',
        });
      }
    };
    reader.readAsText(file);
  };

  const calcButtons: Array<{ label: string; insert?: string; action?: 'ac' | 'del' | 'eq' }> = [
    { label: 'sin', insert: 'sin(' },
    { label: 'cos', insert: 'cos(' },
    { label: 'tan', insert: 'tan(' },
    { label: 'log', insert: 'log(' },
    { label: 'ln', insert: 'ln(' },
    { label: '√', insert: 'sqrt(' },
    { label: 'x²', insert: '^2' },
    { label: 'xʸ', insert: '^' },
    { label: '(', insert: '(' },
    { label: ')', insert: ')' },
    { label: '7', insert: '7' },
    { label: '8', insert: '8' },
    { label: '9', insert: '9' },
    { label: '÷', insert: '/' },
    { label: 'DEL', action: 'del' },
    { label: '4', insert: '4' },
    { label: '5', insert: '5' },
    { label: '6', insert: '6' },
    { label: '×', insert: '*' },
    { label: 'AC', action: 'ac' },
    { label: '1', insert: '1' },
    { label: '2', insert: '2' },
    { label: '3', insert: '3' },
    { label: '−', insert: '-' },
    { label: 'π', insert: 'pi' },
    { label: '0', insert: '0' },
    { label: '.', insert: '.' },
    { label: '%', insert: '%' },
    { label: '+', insert: '+' },
    { label: '=', action: 'eq' },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-4">
      <div className="max-w-[820px] mx-auto w-full py-4 space-y-3">
        {/* Clean 3-Tab Utilities Switcher */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          <button
            type="button"
            onClick={() => onTabChange('notes')}
            className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
              activeTab === 'notes' ? 'bg-[var(--accent)] text-white' : 'text-[var(--muted)]'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{lang === 'ur' ? 'نوٹس' : lang === 'ar' ? 'الملاحظات' : 'Notes'}</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('calculator')}
            className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'calculator' ? 'bg-[var(--accent)] text-white' : 'text-[var(--muted)]'
            }`}
          >
            <Calculator className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {lang === 'ur' ? 'کیلکولیٹر' : lang === 'ar' ? 'الحاسبة' : 'Calculator'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('vault')}
            className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'vault' ? 'bg-[var(--accent)] text-white' : 'text-[var(--muted)]'
            }`}
          >
            <Archive className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{lang === 'ur' ? 'فائل والٹ' : lang === 'ar' ? 'الخزينة' : 'Vault'}</span>
          </button>
        </div>

        {/* 1. Notes Manager */}
        {activeTab === 'notes' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  {lang === 'ur' ? 'تمام نوٹس' : lang === 'ar' ? 'الملاحظات' : 'Notes'} ({notes.length})
                </span>
                <button
                  type="button"
                  onClick={createNote}
                  className="min-h-[32px] px-2.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'نیا' : lang === 'ar' ? 'جديد' : 'New'}</span>
                </button>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute start-2.5 top-2.5" />
                <input
                  type="text"
                  dir="auto"
                  value={noteQuery}
                  onChange={(e) => setNoteQuery(e.target.value)}
                  placeholder={lang === 'ur' ? 'نوٹس تلاش کریں...' : lang === 'ar' ? 'ابحث في الملاحظات...' : 'Search notes...'}
                  className="w-full min-h-[34px] ps-8 pe-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--surface-2)]"
                />
              </div>
              <div className="space-y-1 max-h-60 overflow-y-auto">
                {filteredNotes.length === 0 ? (
                  <p className="text-xs text-[var(--muted)] py-3 text-center">
                    {lang === 'ur' ? 'کوئی نوٹ نہیں۔' : lang === 'ar' ? 'لا توجد ملاحظات بعد.' : 'No notes yet.'}
                  </p>
                ) : (
                  filteredNotes.map((n) => (
                    <div
                      key={n.id}
                      className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl text-xs cursor-pointer ${
                        activeNote?.id === n.id
                          ? 'bg-[var(--surface-2)] font-semibold'
                          : 'hover:bg-[var(--surface-2)]/60'
                      }`}
                    >
                      <button
                        type="button"
                        dir="auto"
                        onClick={() => setSelectedNoteId(n.id)}
                        className="text-start truncate flex-1"
                      >
                        {n.pinned ? '★ ' : ''}
                        {n.title || (lang === 'ur' ? 'بلا عنوان' : lang === 'ar' ? 'بدون عنوان' : 'Untitled')}
                      </button>
                      <button
                        type="button"
                        aria-label="Delete note"
                        onClick={() => setPendingDelete({ type: 'note', id: n.id })}
                        className="p-1 text-[var(--muted)] hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="md:col-span-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5">
              {activeNote ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      dir="auto"
                      value={activeNote.title}
                      onChange={(e) => updateActiveNote({ title: e.target.value })}
                      placeholder={lang === 'ur' ? 'عنوان' : lang === 'ar' ? 'عنوان الملاحظة' : 'Note title'}
                      className="flex-1 min-w-0 min-h-[36px] px-3 text-sm font-semibold rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
                    />
                    <button
                      type="button"
                      onClick={() => updateActiveNote({ pinned: !activeNote.pinned })}
                      className={`min-h-[36px] px-2.5 rounded-xl border border-[var(--border)] text-xs inline-flex items-center gap-1 ${
                        activeNote.pinned ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)]'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                      <span>{lang === 'ur' ? 'پن' : lang === 'ar' ? 'تثبيت' : 'Pin'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(`${activeNote.title}\n\n${activeNote.content}`);
                        setCopiedId(activeNote.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1"
                    >
                      {copiedId === activeNote.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {copiedId === activeNote.id
                          ? lang === 'ur'
                            ? 'کاپی'
                            : lang === 'ar'
                              ? 'تم النسخ'
                              : 'Copied'
                          : lang === 'ur'
                            ? 'کاپی'
                            : lang === 'ar'
                              ? 'نسخ'
                              : 'Copy'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => saveNoteToVault(activeNote)}
                      className="min-h-[36px] px-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>{lang === 'ur' ? 'والٹ' : lang === 'ar' ? 'الخزينة' : 'Vault'}</span>
                    </button>
                  </div>
                  <textarea
                    dir="auto"
                    value={activeNote.content}
                    onChange={(e) => updateActiveNote({ content: e.target.value })}
                    placeholder={
                      lang === 'ur'
                        ? 'یہاں اپنا نوٹ لکھیں (اردو یا انگریزی)...'
                        : lang === 'ar'
                          ? 'اكتب ملاحظتك هنا (بالعربية أو الإنجليزية)...'
                          : 'Write your note here...'
                    }
                    className="w-full h-64 p-3 text-sm rounded-xl border border-[var(--border)] bg-[var(--surface-2)] resize-none focus:outline-none"
                  />
                </>
              ) : (
                <div className="py-12 text-center text-xs text-[var(--muted)]">
                  {lang === 'ur'
                    ? 'شروع کرنے کے لیے نیا نوٹ بنائیں۔'
                    : lang === 'ar'
                      ? 'أنشئ ملاحظة جديدة للبدء.'
                      : 'Create a note to start writing.'}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. Scientific Calculator */}
        {activeTab === 'calculator' && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold">
                {lang === 'ur' ? 'سائنسی کیلکولیٹر' : lang === 'ar' ? 'الحاسبة العلمية' : 'Scientific Calculator'}
              </span>
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5 text-xs">
                {(['DEG', 'RAD'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onAngleModeChange(m)}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      angleMode === m ? 'bg-[var(--accent)] text-white' : ''
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1">
              <input
                type="text"
                dir="ltr"
                value={calcExpression}
                onChange={(e) => onCalcExpressionChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onEvaluateCalc(calcExpression, angleMode);
                  }
                }}
                placeholder="0"
                className="w-full bg-transparent text-end font-mono text-lg sm:text-xl font-bold focus:outline-none"
              />
              {calcHistory[0] && (
                <div dir="ltr" className="text-end font-mono text-xs text-[var(--muted)] truncate">
                  {calcHistory[0].expr} = {calcHistory[0].result}
                </div>
              )}
            </div>

            <div dir="ltr" className="flex items-center justify-between gap-1.5 px-0.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCalcMemory(0);
                    try {
                      localStorage.removeItem('nexora_calc_memory');
                    } catch {}
                  }}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-mono font-semibold hover:bg-[var(--surface-hover)] cursor-pointer"
                  title="Memory Clear"
                >
                  MC
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCalcExpressionChange(calcExpression ? `${calcExpression}${calcMemory}` : String(calcMemory));
                  }}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-mono font-semibold hover:bg-[var(--surface-hover)] cursor-pointer"
                  title="Memory Recall"
                >
                  MR
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const val = Number(evaluateMathExpression(calcExpression || '0', angleMode));
                      if (Number.isFinite(val)) {
                        const next = calcMemory + val;
                        setCalcMemory(next);
                        try {
                          localStorage.setItem('nexora_calc_memory', String(next));
                        } catch {}
                      }
                    } catch {}
                  }}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-mono font-semibold hover:bg-[var(--surface-hover)] cursor-pointer"
                  title="Memory Add"
                >
                  M+
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const val = Number(evaluateMathExpression(calcExpression || '0', angleMode));
                      if (Number.isFinite(val)) {
                        const next = calcMemory - val;
                        setCalcMemory(next);
                        try {
                          localStorage.setItem('nexora_calc_memory', String(next));
                        } catch {}
                      }
                    } catch {}
                  }}
                  className="min-h-[30px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-mono font-semibold hover:bg-[var(--surface-hover)] cursor-pointer"
                  title="Memory Subtract"
                >
                  M-
                </button>
              </div>
              {calcMemory !== 0 && (
                <span className="text-[11px] font-mono font-semibold text-[var(--accent)] px-2 py-0.5 rounded-md bg-[var(--accent)]/10">
                  M = {calcMemory}
                </span>
              )}
            </div>

            <div dir="ltr" className="grid grid-cols-5 gap-1.5">
              {calcButtons.map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => {
                    if (btn.action === 'ac') {
                      onCalcExpressionChange('');
                    } else if (btn.action === 'del') {
                      onCalcExpressionChange(calcExpression.slice(0, -1));
                    } else if (btn.action === 'eq') {
                      onEvaluateCalc(calcExpression, angleMode);
                    } else if (btn.insert) {
                      onCalcExpressionChange(calcExpression + btn.insert);
                    }
                  }}
                  className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold border transition-colors ${
                    btn.action === 'eq'
                      ? 'bg-[var(--accent)] text-white border-transparent'
                      : btn.action === 'ac'
                        ? 'bg-red-500/15 text-red-500 border-red-500/30'
                        : 'bg-[var(--surface-2)] border-[var(--border)] hover:opacity-90'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            {calcHistory.length > 0 && (
              <div className="pt-2 border-t border-[var(--border)] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--muted)]">
                    {lang === 'ur' ? 'حساب کا ریکارڈ' : lang === 'ar' ? 'السجل' : 'History'}
                  </span>
                  {onClearCalcHistory && (
                    <button
                      type="button"
                      onClick={onClearCalcHistory}
                      className="text-xs text-[var(--muted)] hover:text-red-500 cursor-pointer"
                    >
                      {lang === 'ur' ? 'ریکارڈ صاف کریں' : lang === 'ar' ? 'مسح السجل' : 'Clear'}
                    </button>
                  )}
                </div>
                <div className="max-h-28 overflow-y-auto space-y-1">
                  {calcHistory.slice(0, 8).map((h, i) => (
                    <button
                      key={i}
                      type="button"
                      dir="ltr"
                      onClick={() => onCalcExpressionChange(h.result.startsWith('Error') ? h.expr : h.result)}
                      className="w-full text-start px-2.5 py-1 rounded-lg hover:bg-[var(--surface-2)] font-mono text-xs flex justify-between gap-2"
                    >
                      <span className="truncate text-[var(--muted)]">{h.expr}</span>
                      <span className="font-semibold shrink-0 tabular-nums">= {h.result}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. Local File / Export Vault */}
        {activeTab === 'vault' && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold">
                {lang === 'ur'
                  ? 'مقامی فائل اور ایکسپورٹ والٹ'
                  : lang === 'ar'
                    ? 'خزينة الملفات والتصدير'
                    : 'Local File & Export Vault'}{' '}
                ({vaultItems.length})
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <input
                  ref={vaultUploadInputRef}
                  type="file"
                  accept=".txt,.md,.csv,.json,.docx,.xlsx,.pdf,image/*"
                  onChange={(ev) => void handleDirectVaultFileUpload(ev)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingVaultFile}
                  onClick={() => vaultUploadInputRef.current?.click()}
                  className="min-h-[32px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-50 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  {uploadingVaultFile ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileUp className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {lang === 'ur'
                      ? 'فائل اپ لوڈ'
                      : lang === 'ar'
                        ? 'رفع ملف'
                        : 'Upload File'}
                  </span>
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportJson}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="min-h-[32px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'بیک اپ امپورٹ' : lang === 'ar' ? 'استيراد JSON' : 'Import JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={exportAllVaultJson}
                  className="min-h-[32px] px-2.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'JSON بیک اپ' : lang === 'ar' ? 'تصدير JSON' : 'Export JSON'}</span>
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute start-2.5 top-2.5" />
              <input
                type="text"
                dir="auto"
                value={vaultQuery}
                onChange={(e) => setVaultQuery(e.target.value)}
                placeholder={
                  lang === 'ur'
                    ? 'محفوظ فائلیں تلاش کریں...'
                    : lang === 'ar'
                      ? 'ابحث في الملفات المحفوظة...'
                      : 'Search vault files...'
                }
                className="w-full min-h-[34px] ps-8 pe-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--surface-2)]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
              {[
                { id: 'all', label: lang === 'ur' ? 'سبھی' : lang === 'ar' ? 'الكل' : 'All' },
                { id: 'note', label: lang === 'ur' ? 'نوٹس' : lang === 'ar' ? 'ملاحظات' : 'Notes' },
                { id: 'code', label: lang === 'ur' ? 'کوڈ' : lang === 'ar' ? 'أكواد' : 'Code' },
                { id: 'image', label: lang === 'ur' ? 'تصاویر' : lang === 'ar' ? 'وسائط' : 'Media' },
                { id: 'text', label: lang === 'ur' ? 'متن و فائلیں' : lang === 'ar' ? 'نصوص وملفات' : 'Text & Files' },
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setVaultKindFilter(chip.id as typeof vaultKindFilter)}
                  className={`px-2.5 py-1 rounded-lg font-medium shrink-0 cursor-pointer transition-colors ${
                    vaultKindFilter === chip.id
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {importStatus && (
              <div
                dir="auto"
                className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  importStatus.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                    : 'bg-red-500/10 border-red-500/30 text-red-500'
                }`}
              >
                <span>{importStatus.msg}</span>
                <button
                  type="button"
                  onClick={() => setImportStatus(null)}
                  className="text-xs underline shrink-0 cursor-pointer"
                >
                  {lang === 'ur' ? 'بند' : lang === 'ar' ? 'إغلاق' : 'Dismiss'}
                </button>
              </div>
            )}

            {previewVaultItem && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{previewVaultItem.filename}</span>
                  <button
                    type="button"
                    onClick={() => setPreviewVaultItem(null)}
                    className="text-xs text-[var(--accent)]"
                  >
                    {lang === 'ur' ? 'بند کریں' : lang === 'ar' ? 'إغلاق' : 'Close'}
                  </button>
                </div>
                {previewVaultItem.content.startsWith('data:image/') ? (
                  <img
                    src={previewVaultItem.content}
                    alt={previewVaultItem.title}
                    className="max-h-56 rounded-lg object-contain"
                  />
                ) : (
                  <pre className="max-h-48 overflow-auto text-xs font-mono whitespace-pre-wrap break-words">
                    {previewVaultItem.content.slice(0, 6000)}
                  </pre>
                )}
              </div>
            )}

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {filteredVault.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--muted)] space-y-1">
                  <FileText className="w-6 h-6 mx-auto opacity-50" />
                  <p>
                    {lang === 'ur'
                      ? 'ابھی والٹ میں کوئی فائل محفوظ نہیں ہے۔ بلڈر، امیج یا نوٹس سے محفوظ کریں۔'
                      : lang === 'ar'
                        ? 'الخزينة فارغة. احفظ الملفات من المنشئ أو الاستوديو أو الملاحظات.'
                        : 'Vault is empty. Save exports from Builder, Studios, or Notes.'}
                  </p>
                </div>
              ) : (
                filteredVault.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewVaultItem(item)}
                      className="text-start min-w-0 flex-1"
                    >
                      <p dir="auto" className="text-xs font-semibold truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[var(--muted)] truncate">
                        {item.filename} · {item.source}
                      </p>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      {!item.content.startsWith('data:') && (
                        <button
                          type="button"
                          aria-label="Copy item"
                          onClick={() => {
                            void navigator.clipboard.writeText(item.content);
                            setCopiedId(item.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          }}
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-[var(--surface)]"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Download item"
                        onClick={() => downloadVaultItem(item)}
                        className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-[var(--surface)]"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete item"
                        onClick={() => setPendingDelete({ type: 'vault', id: item.id })}
                        className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[var(--muted)] hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={lang === 'ur' ? 'حذف کرنے کی تصدیق' : lang === 'ar' ? 'تأكيد الحذف' : 'Confirm Deletion'}
        message={
          lang === 'ur'
            ? 'کیا آپ واقعی اسے مستقل طور پر حذف کرنا چاہتے ہیں؟'
            : lang === 'ar'
              ? 'هل أنت متأكد أنك تريد حذف هذا العنصر؟'
              : 'Are you sure you want to delete this item?'
        }
        confirmLabel={lang === 'ur' ? 'حذف کریں' : lang === 'ar' ? 'حذف' : 'Delete'}
        cancelLabel={lang === 'ur' ? 'منسوخ' : lang === 'ar' ? 'إلغاء' : 'Cancel'}
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (!target) return;
          if (target.type === 'note') {
            const next = notes.filter((n) => n.id !== target.id);
            onNotesChange(next);
            if (selectedNoteId === target.id) setSelectedNoteId(next[0]?.id || '');
          } else {
            onVaultChange(vaultItems.filter((v) => v.id !== target.id));
            if (previewVaultItem?.id === target.id) setPreviewVaultItem(null);
          }
        }}
      />
    </div>
  );
};
