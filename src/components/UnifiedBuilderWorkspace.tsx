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
  onSaveCloudProject?: () => Promise<boolean>;
  onDeleteCloudProject?: (target: BuilderTargetMode, id: string) => Promise<void>;
  onRequireAuth?: () => void;
  onRunPrompt?: (prompt: string) => void;
}

let cachedReactBundle: string | null = null;

export const UnifiedBuilderWorkspace: React.FC<UnifiedBuilderWorkspaceProps> = ({
  lang,
  state,
  onChange,
  building,
  errorMsg,
  onSaveToVault,
  onFixErrors,
  signedIn = false,
  cloudBuilderProjects = [],
  cloudWebsiteProjects = [],
  onSaveCloudProject,
  onDeleteCloudProject,
  onRequireAuth,
  onRunPrompt,
}) => {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [previewWidth, setPreviewWidth] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [inBuilderPrompt, setInBuilderPrompt] = useState('');
  const [activePath, setActivePath] = useState<string>(
    state.files[0]?.path || state.entryFile || 'index.html'
  );
  const [reactBundle, setReactBundle] = useState<string>(cachedReactBundle || '');
  const [runId, setRunId] = useState(() => `run_${Date.now()}`);
  const [copied, setCopied] = useState(false);
  const [savedVault, setSavedVault] = useState(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const [savedCloudOk, setSavedCloudOk] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<PreviewConsoleEntry[]>([]);
  const [addingFile, setAddingFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  const [pendingDeleteFilePath, setPendingDeleteFilePath] = useState<string | null>(null);
  const [exportStatusMsg, setExportStatusMsg] = useState('');
  const [apkGuideOpen, setApkGuideOpen] = useState(false);

  useEffect(() => {
    if (!state.files.some((f) => f.path === activePath) && state.files[0]) {
      setActivePath(state.files[0].path);
    }
  }, [state.files, activePath]);

  useEffect(() => {
    if (cachedReactBundle) return;
    let cancelled = false;
    fetch('/api/builder/vendor/react-runtime.js')
      .then((r) => (r.ok ? r.text() : ''))
      .then((js) => {
        if (!cancelled && js) {
          cachedReactBundle = js;
          setReactBundle(js);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as {
        source?: string;
        runId?: string;
        type?: string;
        level?: PreviewConsoleEntry['level'];
        text?: string;
      } | null;
      if (!data || data.source !== 'nexora-builder-preview' || data.runId !== runId) return;
      if (data.type === 'console' && typeof data.text === 'string') {
        const lvl = data.level || 'log';
        setConsoleLogs((prev) => [
          ...prev.slice(-79),
          {
            id: `${Date.now()}_${Math.random()}`,
            level: lvl,
            text: data.text!,
            timestamp: Date.now(),
          },
        ]);
        if (lvl === 'error') {
          setConsoleOpen(true);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [runId]);

  const compiled = useMemo(() => {
    if (state.files.length === 0) return { html: '', compileErrors: [] as string[] };
    return compileBuilderPreviewHtml({
      files: state.files,
      entryFile: state.entryFile || 'index.html',
      runId,
      reactBundleScript: reactBundle,
    });
  }, [state.files, state.entryFile, runId, reactBundle]);

  const srcDoc = compiled.html;
  const compileErrors = compiled.compileErrors;

  const activeFile =
    state.files.find((f) => f.path === activePath) || state.files[0] || { path: 'index.html', content: '' };

  const targetMode: BuilderTargetMode = state.projectTarget === 'website' ? 'website' : 'app';

  const applyTemplate = (templateId: string) => {
    const tpl = BUILDER_TEMPLATES.find((x) => x.id === templateId);
    if (!tpl) return;
    setConsoleLogs([]);
    setRunId(`run_${Date.now()}`);
    setActivePath(tpl.files[0]?.path || tpl.entryFile);
    onChange({
      ...state,
      id: undefined,
      projectName: tpl.name,
      framework: tpl.framework,
      entryFile: tpl.entryFile,
      files: tpl.files.map((f) => ({ ...f })),
      summary: tpl.description,
    });
  };

  const handleFrameworkChange = (nextFramework: BuilderFramework) => {
    if (nextFramework === state.framework) return;
    const isCurrentStarter = BUILDER_TEMPLATES.some(
      (tpl) =>
        tpl.files.length === state.files.length &&
        tpl.files.every((tf, idx) => tf.path === state.files[idx]?.path && tf.content === state.files[idx]?.content)
    );
    if (isCurrentStarter) {
      const matching = BUILDER_TEMPLATES.find((t) => t.framework === nextFramework);
      if (matching) {
        applyTemplate(matching.id);
        return;
      }
    }
    onChange({ ...state, framework: nextFramework });
  };

  const handleCopyCode = async () => {
    const content =
      state.files.length === 1
        ? activeFile.content
        : state.files.map((f) => `/* === ${f.path} === */\n${f.content}`).join('\n\n');
    try {
      await navigator.clipboard?.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleFormatActiveFile = () => {
    const formatted = formatCodeBasic(activeFile.path, activeFile.content);
    onChange({
      ...state,
      files: state.files.map((f) => (f.path === activeFile.path ? { ...f, content: formatted } : f)),
    });
  };

  const handleAddFile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFilePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) return;
    if (!state.files.some((f) => f.path === cleaned)) {
      const starterContent = cleaned.endsWith('.css')
        ? '/* Styles */\n'
        : cleaned.endsWith('.json')
          ? '{}\n'
          : cleaned.endsWith('.html')
            ? '<div></div>\n'
            : '// Module\n';
      onChange({
        ...state,
        files: [...state.files, { path: cleaned, content: starterContent }],
      });
    }
    setActivePath(cleaned);
    setNewFilePath('');
    setAddingFile(false);
  };

  const lockedSet = useMemo(() => new Set(state.lockedPaths || []), [state.lockedPaths]);

  const toggleLockFile = (targetPath: string) => {
    const next = new Set(state.lockedPaths || []);
    if (next.has(targetPath)) next.delete(targetPath);
    else next.add(targetPath);
    onChange({ ...state, lockedPaths: Array.from(next) });
  };

  const handleDeleteFile = (pathToDelete: string) => {
    if (state.files.length <= 1 || lockedSet.has(pathToDelete)) return;
    const remaining = state.files.filter((f) => f.path !== pathToDelete);
    onChange({
      ...state,
      files: remaining,
      lockedPaths: (state.lockedPaths || []).filter((p) => p !== pathToDelete),
      entryFile: state.entryFile === pathToDelete ? remaining[0].path : state.entryFile,
    });
    if (activePath === pathToDelete && remaining[0]) {
      setActivePath(remaining[0].path);
    }
  };

  const handleDownloadZip = async () => {
    if (state.files.length === 0) return;
    setExportStatusMsg('');
    const zip = new JSZip();
    let exportedCount = 0;
    for (const f of state.files) {
      const normalized = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
      const base = normalized.split('/').pop()?.toLowerCase() || '';
      if (base.startsWith('.env') && base !== '.env.example') {
        continue;
      }
      zip.file(normalized, f.content);
      exportedCount++;
    }
    if (exportedCount === 0) return;
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      setExportStatusMsg(
        lang === 'ur'
          ? 'ZIP پیکج کی تصدیق ناکام رہی۔'
          : lang === 'ar'
            ? 'فشل التحقق من حزمة ZIP.'
            : 'ZIP archive verification failed: invalid package header.'
      );
      return;
    }
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const filename = `${(state.projectName || 'nexora-app').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.zip`;
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    const kb = Math.max(1, Math.round(bytes.length / 1024));
    setExportStatusMsg(
      lang === 'ur'
        ? `تصدیق شدہ ZIP ڈاؤن لوڈ ہو گئی: ${filename} (${exportedCount} فائلیں · ${kb} KB)`
        : lang === 'ar'
          ? `تم تنزيل ملف ZIP الموثق: ${filename} (${exportedCount} ملفات · ${kb} KB)`
          : `Verified ZIP downloaded: ${filename} (${exportedCount} file${exportedCount === 1 ? '' : 's'} · ${kb} KB).`
    );
  };

  const handleDownloadSingleHtml = () => {
    if (!srcDoc) return;
    setExportStatusMsg('');
    const blob = new Blob([srcDoc], { type: 'text/html;charset=utf-8' });
    if (blob.size < 20) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const filename = `${(state.projectName || 'nexora-app').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.html`;
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    const kb = Math.max(1, Math.round(blob.size / 1024));
    setExportStatusMsg(
      lang === 'ur'
        ? `تصدیق شدہ HTML بنڈل ڈاؤن لوڈ ہو گیا: ${filename} (${kb} KB)`
        : lang === 'ar'
          ? `تم تنزيل حزمة HTML الموثقة: ${filename} (${kb} KB)`
          : `Verified HTML bundle downloaded: ${filename} (${kb} KB).`
    );
  };

  const handleSaveVault = () => {
    if (state.files.length === 0) return;
    const bundleText = state.files
      .map((f) => `// FILE: ${f.path}\n${f.content}`)
      .join('\n\n');
    onSaveToVault({
      title: state.projectName || 'Builder Project',
      kind: 'code',
      filename: `${(state.projectName || 'nexora-app').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.html`,
      mimeType: 'text/html',
      content: srcDoc || bundleText,
      source: 'Builder',
    });
    setSavedVault(true);
    setTimeout(() => setSavedVault(false), 1600);
  };

  const handleEditFile = (nextContent: string) => {
    onChange({
      ...state,
      files: state.files.map((f) => (f.path === activeFile.path ? { ...f, content: nextContent } : f)),
    });
  };

  const lbl = {
    preview: lang === 'ur' ? 'پریویو' : lang === 'ar' ? 'معاينة' : 'Preview',
    code: lang === 'ur' ? 'کوڈ' : lang === 'ar' ? 'الكود' : 'Code',
    copyCode: lang === 'ur' ? 'کوڈ کاپی' : lang === 'ar' ? 'نسخ الكود' : 'Copy Code',
    copied: lang === 'ur' ? 'کاپی ہو گیا' : lang === 'ar' ? 'تم النسخ' : 'Copied',
    saveVault: lang === 'ur' ? 'والٹ میں محفوظ' : lang === 'ar' ? 'حفظ في الخزينة' : 'Save Vault',
    saved: lang === 'ur' ? 'محفوظ' : lang === 'ar' ? 'تم الحفظ' : 'Saved',
    console: lang === 'ur' ? 'کنسول' : lang === 'ar' ? 'وحدة التحكم' : 'Console',
    starter: lang === 'ur' ? 'ٹیمپلیٹ' : lang === 'ar' ? 'قالب البداية' : 'Starter',
    building:
      lang === 'ur'
        ? 'کوڈ اور لائیو پریویو تیار کیا جا رہا ہے...'
        : lang === 'ar'
          ? 'جارٍ إنشاء الكود والمعاينة الحية...'
          : 'Generating multi-file code and live preview...',
  };

  const combinedErrorLog = useMemo(() => {
    const runtimeErrs = consoleLogs
      .filter((l) => l.level === 'error')
      .map((l) => `[runtime] ${l.text}`);
    return [...compileErrors.map((e) => `[compile] ${e}`), ...runtimeErrs].join('\n');
  }, [compileErrors, consoleLogs]);

  const errorCount = compileErrors.length + consoleLogs.filter((l) => l.level === 'error').length;

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-4">
      <div className="max-w-[820px] mx-auto w-full py-4 space-y-3">
        {/* Compact Workspace Header */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <input
                type="text"
                dir="auto"
                aria-label="Project Name"
                value={state.projectName}
                onChange={(e) => onChange({ ...state, projectName: e.target.value })}
                className="w-full bg-transparent text-sm sm:text-base font-bold truncate focus:outline-none focus:underline"
              />
              {state.summary && (
                <p dir="auto" className="text-xs text-[var(--muted)] line-clamp-2">
                  {state.summary}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
                <button
                  type="button"
                  onClick={() => onChange({ ...state, projectTarget: 'app' })}
                  className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    targetMode === 'app' ? 'bg-[var(--accent)] text-white' : ''
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'ایپ' : lang === 'ar' ? 'تطبيق' : 'App'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ ...state, projectTarget: 'website' })}
                  className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    targetMode === 'website' ? 'bg-[var(--accent)] text-white' : ''
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>{lang === 'ur' ? 'ویب سائٹ' : lang === 'ar' ? 'موقع' : 'Website'}</span>
                </button>
              </div>

              {targetMode === 'website' && (
                <select
                  aria-label="Website Category"
                  value={state.websiteCategory || 'landing'}
                  onChange={(e) =>
                    onChange({
                      ...state,
                      websiteCategory: e.target.value as WebsiteCategory,
                    })
                  }
                  className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
                >
                  <option value="landing">{lang === 'ur' ? 'لینڈنگ پیج' : lang === 'ar' ? 'صفحة هبوط' : 'Landing'}</option>
                  <option value="business">{lang === 'ur' ? 'بزنس' : lang === 'ar' ? 'أعمال' : 'Business'}</option>
                  <option value="dashboard">{lang === 'ur' ? 'ڈیش بورڈ' : lang === 'ar' ? 'لوحة تحكم' : 'Dashboard'}</option>
                  <option value="form">{lang === 'ur' ? 'فارم' : lang === 'ar' ? 'نموذج' : 'Form'}</option>
                  <option value="educational">{lang === 'ur' ? 'تعلیمی' : lang === 'ar' ? 'تعليمي' : 'Educational'}</option>
                </select>
              )}

              <select
                aria-label="Target Framework"
                value={state.framework}
                onChange={(e) => handleFrameworkChange(e.target.value as BuilderFramework)}
                className="min-h-[36px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                <option value="html-js">HTML / CSS / JS</option>
                <option value="react-ts">React + TSX</option>
                <option value="typescript">TypeScript App</option>
              </select>

              <select
                aria-label="Load Starter Template"
                value=""
                onChange={(e) => {
                  if (e.target.value) setPendingTemplateId(e.target.value);
                }}
                className="min-h-[36px] max-w-[130px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
              >
                <option value="">{lbl.starter}...</option>
                {BUILDER_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('preview')}
                  className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    viewMode === 'preview' ? 'bg-[var(--accent)] text-white' : ''
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{lbl.preview}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('code')}
                  className={`min-h-[32px] px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                    viewMode === 'code' ? 'bg-[var(--accent)] text-white' : ''
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{lbl.code}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Clean Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? lbl.copied : lbl.copyCode}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleDownloadZip()}
                className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ZIP</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSingleHtml}
                className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>HTML</span>
              </button>

              <button
                type="button"
                onClick={handleSaveVault}
                className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {savedVault ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Archive className="w-3.5 h-3.5" />}
                <span>{savedVault ? lbl.saved : lbl.saveVault}</span>
              </button>

              <button
                type="button"
                disabled={savingCloud}
                onClick={async () => {
                  if (!signedIn) {
                    onRequireAuth?.();
                    return;
                  }
                  if (!onSaveCloudProject) return;
                  setSavingCloud(true);
                  const ok = await onSaveCloudProject();
                  setSavingCloud(false);
                  if (ok) {
                    setSavedCloudOk(true);
                    setTimeout(() => setSavedCloudOk(false), 1800);
                  }
                }}
                className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {savingCloud ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : savedCloudOk ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5 text-[var(--accent)]" />
                )}
                <span>
                  {savedCloudOk
                    ? lang === 'ur'
                      ? 'کلاؤڈ محفوظ'
                      : lang === 'ar'
                        ? 'محفوظ بالسحابة'
                        : 'Saved to Cloud'
                    : lang === 'ur'
                      ? 'کلاؤڈ محفوظ'
                      : lang === 'ar'
                        ? 'حفظ سحابي'
                        : 'Save Cloud'}
                </span>
              </button>

              {signedIn && (cloudBuilderProjects.length > 0 || cloudWebsiteProjects.length > 0) && (
                <select
                  aria-label="Open Cloud Project"
                  value=""
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) return;
                    const [kind, id] = val.split('::');
                    if (kind === 'app') {
                      const p = cloudBuilderProjects.find((x) => x.id === id);
                      if (p) {
                        setConsoleLogs([]);
                        setRunId(`run_${Date.now()}`);
                        onChange({
                          id: p.id,
                          projectTarget: 'app',
                          projectName: p.name,
                          framework: p.framework,
                          entryFile: p.entryFile,
                          files: p.files.map((f) => ({ ...f })),
                          summary: p.description,
                        });
                      }
                    } else if (kind === 'website') {
                      const w = cloudWebsiteProjects.find((x) => x.id === id);
                      if (w) {
                        setConsoleLogs([]);
                        setRunId(`run_${Date.now()}`);
                        onChange({
                          id: w.id,
                          projectTarget: 'website',
                          websiteCategory: w.category,
                          projectName: w.name,
                          framework: w.stack === 'react-ts' ? 'react-ts' : 'html-js',
                          entryFile: w.entryFile,
                          files: w.files.map((f) => ({ ...f })),
                          summary: w.description,
                        });
                      }
                    }
                  }}
                  className="min-h-[34px] max-w-[160px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
                >
                  <option value="">
                    {lang === 'ur'
                      ? `کلاؤڈ پروجیکٹس (${cloudBuilderProjects.length + cloudWebsiteProjects.length})`
                      : lang === 'ar'
                        ? `مشاريع السحابة (${cloudBuilderProjects.length + cloudWebsiteProjects.length})`
                        : `Cloud (${cloudBuilderProjects.length + cloudWebsiteProjects.length})`}
                  </option>
                  {cloudBuilderProjects.map((p) => (
                    <option key={`app-${p.id}`} value={`app::${p.id}`}>
                      [App] {p.name}
                    </option>
                  ))}
                  {cloudWebsiteProjects.map((w) => (
                    <option key={`web-${w.id}`} value={`website::${w.id}`}>
                      [Web] {w.name}
                    </option>
                  ))}
                </select>
              )}

              {signedIn && state.id && onDeleteCloudProject && (
                <button
                  type="button"
                  title="Delete from Cloud"
                  onClick={() => void onDeleteCloudProject(targetMode, state.id!)}
                  className="min-h-[34px] px-2 rounded-lg border border-red-500/30 bg-red-500/10 text-red-500 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setApkGuideOpen((o) => !o)}
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 cursor-pointer ${
                  apkGuideOpen
                    ? 'bg-[var(--accent)] text-white border-transparent'
                    : 'border-[var(--border)] bg-[var(--surface-2)]'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                <span>{lang === 'ur' ? 'APK گائیڈ' : lang === 'ar' ? 'دليل APK' : 'APK Guide'}</span>
              </button>

              {errorCount > 0 && onFixErrors && (
                <button
                  type="button"
                  disabled={building}
                  onClick={() => onFixErrors(combinedErrorLog)}
                  className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'ur'
                      ? 'AI سے خرابی ٹھیک کریں'
                      : lang === 'ar'
                        ? 'إصلاح الأخطاء بالذكاء'
                        : 'Fix Errors with AI'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setConsoleOpen((o) => !o)}
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 cursor-pointer ${
                  consoleOpen
                    ? 'bg-[var(--accent)] text-white border-transparent'
                    : errorCount > 0
                      ? 'border-red-500/40 bg-red-500/10 text-red-500'
                      : 'border-[var(--border)] bg-[var(--surface-2)]'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  {lbl.console} ({consoleLogs.length + compileErrors.length})
                </span>
              </button>
            </div>

            {viewMode === 'preview' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Desktop Preview"
                  onClick={() => setPreviewWidth('desktop')}
                  className={`min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[var(--border)] cursor-pointer ${
                    previewWidth === 'desktop' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)]'
                  }`}
                >
                  <Laptop className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Tablet Preview"
                  onClick={() => setPreviewWidth('tablet')}
                  className={`min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[var(--border)] cursor-pointer ${
                    previewWidth === 'tablet' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)]'
                  }`}
                >
                  <Tablet className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Mobile Preview"
                  onClick={() => setPreviewWidth('mobile')}
                  className={`min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[var(--border)] cursor-pointer ${
                    previewWidth === 'mobile' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)]'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Reload Preview"
                  onClick={() => {
                    setConsoleLogs([]);
                    setRunId(`run_${Date.now()}`);
                  }}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* In-Workspace AI Builder Prompt Bar */}
          <div className="pt-2.5 border-t border-[var(--border)] flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <input
                type="text"
                dir="auto"
                value={inBuilderPrompt}
                onChange={(e) => setInBuilderPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && inBuilderPrompt.trim() && !building) {
                    e.preventDefault();
                    if (onRunPrompt) {
                      onRunPrompt(inBuilderPrompt.trim());
                      setInBuilderPrompt('');
                    }
                  }
                }}
                placeholder={
                  targetMode === 'website'
                    ? lang === 'ur'
                      ? 'ویب سائٹ کے لیے نیا سیکشن یا تبدیلی لکھیں (مثلاً "ڈارک موڈ اور رابطہ فارم شامل کریں")...'
                      : lang === 'ar'
                        ? 'صف ما تريد إضافته أو تعديله في هذا الموقع...'
                        : 'Describe a feature or change for this website (e.g. "Add a modern pricing card and lead form")...'
                    : lang === 'ur'
                      ? 'ایپ کے لیے فیچر یا تبدیلی لکھیں (مثلاً "سرچ فلٹر، اسٹیٹس کاؤنٹر اور ڈارک موڈ")...'
                      : lang === 'ar'
                        ? 'صف ما تريد إضافته أو تعديله في هذا التطبيق...'
                        : 'Describe a feature to build or update (e.g. "Add a search filter and KPI stats")...'
                }
                className="w-full min-h-[38px] px-3 pe-8 text-xs rounded-xl border border-[var(--border)] bg-[var(--surface-2)] focus:outline-none"
              />
              {inBuilderPrompt && (
                <button
                  type="button"
                  aria-label="Clear"
                  onClick={() => setInBuilderPrompt('')}
                  className="absolute end-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)] text-xs cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={building || !inBuilderPrompt.trim()}
              onClick={() => {
                if (onRunPrompt && inBuilderPrompt.trim()) {
                  onRunPrompt(inBuilderPrompt.trim());
                  setInBuilderPrompt('');
                }
              }}
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--accent)] hover:opacity-90 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {building ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              <span>
                {lang === 'ur'
                  ? 'AI سے بنائیں'
                  : lang === 'ar'
                    ? 'توليد بالذكاء'
                    : 'Build / Update'}
              </span>
            </button>
          </div>
        </div>

        {exportStatusMsg && (
          <div dir="auto" className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-500 flex items-center justify-between gap-2">
            <span>{exportStatusMsg}</span>
            <button
              type="button"
              onClick={() => setExportStatusMsg('')}
              className="text-xs underline shrink-0 cursor-pointer"
            >
              {lang === 'ur' ? 'بند' : lang === 'ar' ? 'إغلاق' : 'Dismiss'}
            </button>
          </div>
        )}

        {errorMsg && (
          <div dir="auto" className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        {apkGuideOpen && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-sm">
                {lang === 'ur'
                  ? 'Android APK پیکجنگ گائیڈ (Capacitor / WebView)'
                  : lang === 'ar'
                    ? 'دليل حزم Android APK (Capacitor / WebView)'
                    : 'Android APK Packaging Guide (Capacitor / WebView)'}
              </h3>
            </div>
            <p dir="auto" className="text-[var(--muted)] leading-relaxed">
              {lang === 'ur'
                ? 'اس سرور ماحول میں Android SDK یا Gradle انسٹال نہیں ہے، اس لیے براہِ راست APK کمپائل نہیں ہو سکتی۔ اوپر سے ZIP ڈاؤن لوڈ کر کے اپنے کمپیوٹر پر Capacitor کے ساتھ حقیقی APK بنائیں:'
                : lang === 'ar'
                  ? 'لا يحتوي هذا الخادم على Android SDK أو Gradle، لذا يتم تصدير مشروع ويب (ZIP/HTML). لإنشاء APK حقيقي على جهازك باستخدام Capacitor:'
                  : 'Android SDK and Gradle are not installed on this web server, so this workspace exports verified Web ZIP and HTML bundles cleanly. To package your exported ZIP into a signed Android APK locally using Capacitor:'}
            </p>
            <pre dir="ltr" className="p-2.5 rounded-xl bg-[#0d1117] text-slate-200 font-mono text-[11px] overflow-x-auto leading-relaxed">
{`npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init "${state.projectName || 'NexoraApp'}" com.nexora.app --web-dir .
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug`}
            </pre>
          </div>
        )}

        {compileErrors.length > 0 && (
          <div dir="ltr" className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 space-y-2 font-mono">
            <div className="space-y-1">
              {compileErrors.map((err, idx) => (
                <p key={idx}>{err}</p>
              ))}
            </div>
            {onFixErrors && (
              <button
                type="button"
                disabled={building}
                onClick={() => onFixErrors(combinedErrorLog)}
                className="min-h-[30px] px-2.5 rounded-lg bg-red-600 text-white font-sans text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>
                  {lang === 'ur'
                    ? 'AI سے خرابی ٹھیک کریں'
                    : lang === 'ar'
                      ? 'إصلاح الأخطاء بالذكاء'
                      : 'Fix Errors with AI'}
                </span>
              </button>
            )}
          </div>
        )}

        {building && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />
            <span dir="auto">{lbl.building}</span>
          </div>
        )}

        {/* Preview / Code Stage */}
        {viewMode === 'preview' ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 sm:p-3 flex justify-center overflow-hidden">
            <iframe
              key={runId}
              title="NEXORA Builder Preview"
              sandbox="allow-scripts allow-forms allow-modals"
              srcDoc={srcDoc}
              className={`h-[420px] sm:h-[480px] bg-white rounded-xl border border-[var(--border)] transition-all ${
                previewWidth === 'mobile'
                  ? 'w-[360px] max-w-full'
                  : previewWidth === 'tablet'
                    ? 'w-[768px] max-w-full'
                    : 'w-full'
              }`}
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border)] bg-[var(--surface-2)]">
              <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1">
                {state.files.map((f) => {
                  const isLocked = lockedSet.has(f.path);
                  return (
                    <div key={f.path} className="inline-flex items-center shrink-0">
                      <button
                        type="button"
                        onClick={() => setActivePath(f.path)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                          f.path === activeFile.path
                            ? 'bg-[var(--accent)] text-white'
                            : 'hover:bg-slate-500/10'
                        }`}
                      >
                        {isLocked && <Lock className="w-3 h-3 shrink-0" />}
                        <span>{f.path}</span>
                      </button>
                      {state.files.length > 1 && f.path === activeFile.path && !isLocked && (
                        <button
                          type="button"
                          aria-label={`Delete ${f.path}`}
                          onClick={() => setPendingDeleteFilePath(f.path)}
                          className="ms-0.5 p-1 text-[var(--muted)] hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleLockFile(activeFile.path)}
                  title="Lock file against AI overwrites"
                  className={`min-h-[30px] px-2 rounded-lg border text-xs inline-flex items-center gap-1 cursor-pointer ${
                    lockedSet.has(activeFile.path)
                      ? 'bg-amber-600 text-white border-transparent'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                >
                  {lockedSet.has(activeFile.path) ? (
                    <Lock className="w-3 h-3" />
                  ) : (
                    <Unlock className="w-3 h-3" />
                  )}
                  <span>
                    {lockedSet.has(activeFile.path)
                      ? lang === 'ur'
                        ? 'مقفل'
                        : lang === 'ar'
                          ? 'مقفل'
                          : 'Locked'
                      : lang === 'ur'
                        ? 'لاک'
                        : lang === 'ar'
                          ? 'قفل'
                          : 'Lock'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleFormatActiveFile}
                  className="min-h-[30px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" />
                  <span>{lang === 'ur' ? 'فارمیٹ' : lang === 'ar' ? 'تنسيق' : 'Format'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAddingFile((v) => !v)}
                  className="min-h-[30px] px-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <FilePlus2 className="w-3 h-3" />
                  <span>{lang === 'ur' ? 'نئی فائل' : lang === 'ar' ? 'ملف جديد' : 'File'}</span>
                </button>
              </div>
            </div>

            {addingFile && (
              <form
                onSubmit={handleAddFile}
                className="px-3 py-2 border-b border-[var(--border)] bg-[var(--surface)] flex items-center gap-2"
              >
                <input
                  type="text"
                  dir="ltr"
                  autoFocus
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder="e.g. src/helper.ts or about.html"
                  className="flex-1 min-h-[32px] px-2.5 text-xs font-mono rounded-lg border border-[var(--border)] bg-[var(--surface-2)]"
                />
                <button
                  type="submit"
                  className="min-h-[32px] px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium cursor-pointer"
                >
                  {lang === 'ur' ? 'شامل کریں' : lang === 'ar' ? 'إضافة' : 'Add'}
                </button>
              </form>
            )}

            <textarea
              dir="ltr"
              spellCheck={false}
              value={activeFile.content}
              onChange={(e) => handleEditFile(e.target.value)}
              className="w-full h-[380px] sm:h-[440px] p-3 font-mono text-xs sm:text-[13px] leading-relaxed bg-[#0d1117] text-slate-100 focus:outline-none resize-none"
            />
          </div>
        )}

        {/* Sandbox Console Diagnostics Panel */}
        {consoleOpen && (
          <div className="rounded-2xl border border-[var(--border)] bg-[#0d1117] text-slate-200 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-mono font-semibold">{lbl.console}</span>
              <button
                type="button"
                onClick={() => setConsoleLogs([])}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                {lang === 'ur' ? 'صاف کریں' : lang === 'ar' ? 'مسح' : 'Clear'}
              </button>
            </div>
            <div dir="ltr" className="max-h-36 overflow-y-auto p-2.5 space-y-1 font-mono text-xs">
              {compileErrors.length === 0 && consoleLogs.length === 0 ? (
                <p className="text-slate-500">No runtime logs yet.</p>
              ) : (
                <>
                  {compileErrors.map((err, i) => (
                    <div key={`ce-${i}`} className="text-red-400">
                      [compile] {err}
                    </div>
                  ))}
                  {consoleLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className={
                        entry.level === 'error'
                          ? 'text-red-400'
                          : entry.level === 'warn'
                            ? 'text-amber-300'
                            : 'text-slate-300'
                      }
                    >
                      [{entry.level}] {entry.text}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(pendingTemplateId)}
        title={lang === 'ur' ? 'نیا ٹیمپلیٹ لوڈ کریں؟' : lang === 'ar' ? 'تحميل قالب جديد؟' : 'Load Starter Template?'}
        message={
          lang === 'ur'
            ? 'اس سے بلڈر میں موجودہ فائلیں منتخب کردہ ٹیمپلیٹ سے تبدیل ہو جائیں گی۔'
            : lang === 'ar'
              ? 'سيؤدي هذا إلى استبدال الملفات الحالية في المنشئ بالقالب المحدد.'
              : 'This will replace the current files in the Builder workspace with the selected template.'
        }
        confirmLabel={lang === 'ur' ? 'لوڈ کریں' : lang === 'ar' ? 'تحميل' : 'Load Template'}
        cancelLabel={lang === 'ur' ? 'منسوخ' : lang === 'ar' ? 'إلغاء' : 'Cancel'}
        destructive={false}
        onCancel={() => setPendingTemplateId(null)}
        onConfirm={() => {
          const id = pendingTemplateId;
          setPendingTemplateId(null);
          if (id) applyTemplate(id);
        }}
      />

      <ConfirmModal
        open={Boolean(pendingDeleteFilePath)}
        title={lang === 'ur' ? 'فائل حذف کریں؟' : lang === 'ar' ? 'حذف الملف؟' : 'Delete Builder File?'}
        message={
          pendingDeleteFilePath
            ? lang === 'ur'
              ? `کیا آپ "${pendingDeleteFilePath}" کو پروجیکٹ سے حذف کرنا چاہتے ہیں؟`
              : lang === 'ar'
                ? `هل تريد حذف "${pendingDeleteFilePath}" من المشروع؟`
                : `Are you sure you want to remove "${pendingDeleteFilePath}" from this project?`
            : ''
        }
        confirmLabel={lang === 'ur' ? 'حذف کریں' : lang === 'ar' ? 'حذف' : 'Delete'}
        cancelLabel={lang === 'ur' ? 'منسوخ' : lang === 'ar' ? 'إلغاء' : 'Cancel'}
        destructive
        onCancel={() => setPendingDeleteFilePath(null)}
        onConfirm={() => {
          const targetPath = pendingDeleteFilePath;
          setPendingDeleteFilePath(null);
          if (targetPath) handleDeleteFile(targetPath);
        }}
      />
    </div>
  );
};
