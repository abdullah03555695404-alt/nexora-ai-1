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
  };
}

function renderHighlightedLine(line: string, filePath: string): React.ReactNode {
  if (!line) return '\u00A0';
  const trimmed = line.trimStart();
  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('<!--')
  ) {
    return <span className="text-emerald-400/90">{line}</span>;
  }

  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  if (ext === 'html' || ext === 'htm') {
    const parts = line.split(/(<\/?[a-zA-Z0-9-]+|\b[a-zA-Z-]+=|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g);
    return parts.map((part, idx) => {
      if (!part) return null;
      if (part.startsWith('<')) return <span key={idx} className="text-sky-400">{part}</span>;
      if (part.endsWith('=')) return <span key={idx} className="text-amber-300">{part}</span>;
      if (part.startsWith('"') || part.startsWith("'")) {
        return <span key={idx} className="text-emerald-300">{part}</span>;
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  }

  const parts = line.split(
    /(\b(?:import|export|from|const|let|var|function|return|if|else|interface|type|async|await|for|of|in|new|true|false|null|undefined|class|extends)\b|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g
  );
  return parts.map((part, idx) => {
    if (!part) return null;
    if (
      /^(import|export|from|const|let|var|function|return|if|else|interface|type|async|await|for|of|in|new|true|false|null|undefined|class|extends)$/.test(
        part
      )
    ) {
      return <span key={idx} className="text-violet-400 font-medium">{part}</span>;
    }
    if (part.startsWith('"') || part.startsWith("'") || part.startsWith('`')) {
      return <span key={idx} className="text-emerald-300">{part}</span>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const AppBuilder: React.FC<AppBuilderProps> = ({
  lang,
  t,
  authToken,
  onSaveOutput,
  onUsageChange,
}) => {
  const [projects, setProjects] = useState<BuilderProject[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_BUILDER_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      const valid = Array.isArray(parsed)
        ? parsed.filter(
            (p): p is BuilderProject =>
              Boolean(p) && typeof p.id === 'string' && Array.isArray(p.files) && p.files.length > 0
          )
        : [];
      return valid.length > 0 ? valid : [createProjectFromTemplate('react-saas-starter')];
    } catch {
      return [createProjectFromTemplate('react-saas-starter')];
    }
  });

  const [activeProjectId, setActiveProjectId] = useState<string>(() => projects[0]?.id || '');
  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  const [openTabs, setOpenTabs] = useState<string[]>(() =>
    activeProject?.files.slice(0, 3).map((f) => f.path) || ['index.html']
  );
  const [activeFilePath, setActiveFilePath] = useState<string>(
    () => activeProject?.files[0]?.path || 'index.html'
  );

  // Responsive mobile pane switcher & desktop view toggles
  const [mobilePane, setMobilePane] = useState<'files' | 'editor' | 'preview' | 'ai'>('editor');
  const [rightPane, setRightPane] = useState<'preview' | 'ai'>('preview');
  const [editorMode, setEditorMode] = useState<'edit' | 'highlight'>('edit');
  const [viewportMode, setViewportMode] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');

  // Explorer state
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [newPathInput, setNewPathInput] = useState('');
  const [showNewFileBar, setShowNewFileBar] = useState<'file' | 'folder' | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Preview & Console runtime state
  const [reactBundleScript, setReactBundleScript] = useState('');
  const [isRunning, setIsRunning] = useState(true);
  const [runNonce, setRunNonce] = useState(1);
  const [consoleLogs, setConsoleLogs] = useState<PreviewConsoleEntry[]>([]);
  const [showConsole, setShowConsole] = useState(false);

  // AI Architect state
  const [aiMode, setAiMode] = useState<'generate' | 'edit' | 'improve-ui' | 'fix-error' | 'explain'>('edit');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiReply, setAiReply] = useState<{
    summary: string;
    explanation: string;
    changedFiles: string[];
    warnings: string[];
  } | null>(null);
  const [undoFilesSnapshot, setUndoFilesSnapshot] = useState<BuilderFile[] | null>(null);

  // Project dialogs & notifications
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [showDeployModal, setShowDeployModal] = useState(false);
  const [renamingProject, setRenamingProject] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    destructive?: boolean;
    action: () => void;
  } | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeRunId = useMemo(() => `${activeProject.id}_${runNonce}`, [activeProject.id, runNonce]);

  // Persist locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_BUILDER_KEY, JSON.stringify(projects.slice(0, 30)));
    } catch {
      // Ignore quota errors
    }
  }, [projects]);

  // Reload projects when JSON backup is imported
  useEffect(() => {
    const onRestore = () => {
      try {
        const raw = localStorage.getItem(STORAGE_BUILDER_KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        const valid = Array.isArray(parsed)
          ? parsed.filter(
              (p): p is BuilderProject =>
                Boolean(p) && typeof p.id === 'string' && Array.isArray(p.files) && p.files.length > 0
            )
          : [];
        if (valid.length > 0) {
          setProjects(valid);
          setActiveProjectId(valid[0].id);
        }
      } catch {
        // Ignore malformed backup payload
      }
    };
    window.addEventListener('nexora-backup-restored', onRestore);
    return () => window.removeEventListener('nexora-backup-restored', onRestore);
  }, []);

  // Fetch hermetic React 19 bundle once from backend (no external CDN required)
  useEffect(() => {
    fetch('/api/builder/vendor/react-runtime.js')
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (txt) setReactBundleScript(txt);
      })
      .catch(() => {});
  }, []);

  // Sync projects down when user signs in
  useEffect(() => {
    if (!authToken) return;
    fetch('/api/builder/projects', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ projects?: BuilderProject[] }>) : null))
      .then((data) => {
        if (!data?.projects?.length) return;
        setProjects((prev) => {
          const map = new Map<string, BuilderProject>();
          for (const p of prev) map.set(p.id, p);
          for (const cloud of data.projects!) {
            const existing = map.get(cloud.id);
            if (!existing || cloud.updatedAt >= existing.updatedAt) {
              map.set(cloud.id, cloud);
            }
          }
          return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        });
      })
      .catch(() => {});
  }, [authToken]);

  // Keep valid active file & tabs when switching projects
  useEffect(() => {
    if (!activeProject) return;
    const paths = activeProject.files.map((f) => f.path);
    if (!paths.includes(activeFilePath)) {
      setActiveFilePath(paths[0] || '');
    }
    setOpenTabs((prev) => {
      const kept = prev.filter((p) => paths.includes(p));
      return kept.length > 0 ? kept : paths.slice(0, 3);
    });
  }, [activeProject, activeFilePath]);

  // Receive sandboxed iframe console/error messages safely
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const d = event.data as {
        source?: string;
        runId?: string;
        type?: string;
        level?: 'log' | 'info' | 'warn' | 'error';
        text?: string;
      } | null;
      if (!d || d.source !== 'nexora-builder-preview' || d.runId !== activeRunId) return;
      if (d.type === 'console' && typeof d.text === 'string') {
        setConsoleLogs((prev) => [
          ...prev.slice(-120),
          {
            id: crypto.randomUUID(),
            level: d.level || 'log',
            text: d.text!.slice(0, 1000),
            timestamp: Date.now(),
          },
        ]);
        if (d.level === 'error') {
          setShowConsole(true);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeRunId]);

  const updateActiveProject = useCallback(
    (updater: (proj: BuilderProject) => BuilderProject) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...updater(p), updatedAt: Date.now() } : p))
      );
    },
    [activeProject.id]
  );

  const activeFile = useMemo(
    () => activeProject.files.find((f) => f.path === activeFilePath) || activeProject.files[0] || null,
    [activeProject.files, activeFilePath]
  );

  const needsReactRuntime =
    activeProject.framework === 'react-ts' ||
    activeProject.files.some((f) => /\.(tsx|jsx)$/i.test(f.path));

  const compiledPreview = useMemo(() => {
    if (!isRunning) return { html: '', compileErrors: [] as string[] };
    if (needsReactRuntime && !reactBundleScript) {
      return { html: '', compileErrors: [] as string[] };
    }
    return compileBuilderPreviewHtml({
      files: activeProject.files,
      entryFile: activeProject.entryFile,
      runId: activeRunId,
      reactBundleScript,
    });
  }, [
    isRunning,
    needsReactRuntime,
    reactBundleScript,
    activeProject.files,
    activeProject.entryFile,
    activeRunId,
  ]);

  const errorCount = useMemo(
    () =>
      compiledPreview.compileErrors.length +
      consoleLogs.filter((l) => l.level === 'error').length,
    [compiledPreview.compileErrors.length, consoleLogs]
  );

  const triggerPreviewRefresh = (clearLogs = true) => {
    if (clearLogs) setConsoleLogs([]);
    setIsRunning(true);
    setRunNonce((n) => n + 1);
  };

  const handleFileContentChange = (nextContent: string) => {
    if (!activeFile) return;
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.map((f) => (f.path === activeFile.path ? { ...f, content: nextContent } : f)),
    }));
  };

  const openFileInEditor = (path: string) => {
    setActiveFilePath(path);
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setMobilePane('editor');
  };

  const handleSaveProject = async () => {
    setErrorMsg('');
    const current = { ...activeProject, updatedAt: Date.now() };
    updateActiveProject(() => current);
    if (authToken) {
      try {
        const resp = await fetch('/api/builder/projects', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(current),
        });
        if (!resp.ok) {
          const d = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error || 'Cloud save failed.');
        }
        setStatusMsg(`Saved "${current.name}" to SQLite Cloud & browser storage.`);
        return;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Cloud sync failed (saved locally).');
        return;
      }
    }
    onSaveOutput(
      `App Project — ${current.name}`,
      current.files.map((f) => `// === ${f.path} ===\n${f.content}`).join('\n\n'),
      'builder'
    );
    setStatusMsg(`Saved "${current.name}" locally & exported snapshot to File Manager.`);
  };

  const handleCreateFileOrFolder = () => {
    const clean = newPathInput
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\.\./g, '');
    if (!clean) return;
    setErrorMsg('');

    const targetPath = showNewFileBar === 'folder' ? `${clean.replace(/\/+$/, '')}/index.ts` : clean;
    if (activeProject.files.some((f) => f.path === targetPath)) {
      setErrorMsg(`File "${targetPath}" already exists.`);
      return;
    }

    const defaultContent = targetPath.endsWith('.html')
      ? `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>Page</title>\n</head>\n<body>\n  <div id="root"></div>\n</body>\n</html>`
      : targetPath.endsWith('.css')
        ? `/* Styles for ${targetPath} */\n`
        : targetPath.endsWith('.tsx')
          ? `import React from 'react';\n\nexport const Component: React.FC = () => {\n  return <div>New Component</div>;\n};\n`
          : `// ${targetPath}\nexport {};\n`;

    updateActiveProject((proj) => ({
      ...proj,
      files: [...proj.files, { path: targetPath, content: defaultContent }],
    }));
    openFileInEditor(targetPath);
    setNewPathInput('');
    setShowNewFileBar(null);
  };

  const handleConfirmRenameFile = (oldPath: string) => {
    const clean = renameValue.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.\./g, '');
    if (!clean || clean === oldPath) {
      setRenamingPath(null);
      return;
    }
    if (activeProject.files.some((f) => f.path === clean)) {
      setErrorMsg(`"${clean}" already exists.`);
      return;
    }
    updateActiveProject((proj) => ({
      ...proj,
      entryFile: proj.entryFile === oldPath ? clean : proj.entryFile,
      files: proj.files.map((f) => (f.path === oldPath ? { ...f, path: clean } : f)),
    }));
    setOpenTabs((prev) => prev.map((tPath) => (tPath === oldPath ? clean : tPath)));
    if (activeFilePath === oldPath) setActiveFilePath(clean);
    setRenamingPath(null);
  };

  const performDeleteFile = (pathToDelete: string) => {
    if (activeProject.files.length <= 1) {
      setErrorMsg('A project must keep at least one file.');
      return;
    }
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.filter((f) => f.path !== pathToDelete),
    }));
    setOpenTabs((prev) => prev.filter((p) => p !== pathToDelete));
    setStatusMsg(`Deleted file "${pathToDelete}".`);
  };

  const handleDeleteFile = (pathToDelete: string) => {
    if (activeProject.files.length <= 1) {
      setErrorMsg('A project must keep at least one file.');
      return;
    }
    setPendingConfirm({
      title: `${t.common.delete}: ${pathToDelete}`,
      message: `${t.common.confirmDelete} ("${pathToDelete}")`,
      destructive: true,
      action: () => performDeleteFile(pathToDelete),
    });
  };

  const handleDuplicateProject = () => {
    const copy: BuilderProject = {
      ...activeProject,
      id: crypto.randomUUID(),
      name: `${activeProject.name} (Copy)`,
      files: activeProject.files.map((f) => ({ ...f })),
      updatedAt: Date.now(),
    };
    setProjects((prev) => [copy, ...prev]);
    setActiveProjectId(copy.id);
    setStatusMsg(`Duplicated project as "${copy.name}".`);
  };

  const performDeleteProject = async () => {
    if (projects.length <= 1) {
      const fresh = createProjectFromTemplate('blank-html');
      setProjects([fresh]);
      setActiveProjectId(fresh.id);
      setStatusMsg('Reset workspace to a clean starter project.');
      return;
    }
    const idToDelete = activeProject.id;
    const deletedName = activeProject.name;
    setProjects((prev) => {
      const rest = prev.filter((p) => p.id !== idToDelete);
      if (rest[0]) setActiveProjectId(rest[0].id);
      return rest;
    });
    if (authToken) {
      await fetch(`/api/builder/projects/${encodeURIComponent(idToDelete)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    setStatusMsg(`Deleted project "${deletedName}".`);
  };

  const handleDeleteProject = () => {
    setPendingConfirm({
      title: `${t.common.delete}: ${activeProject.name}`,
      message:
        projects.length <= 1
          ? `Reset "${activeProject.name}" to a clean starter project?`
          : `${t.common.confirmDelete} ("${activeProject.name}")`,
      destructive: true,
      action: () => {
        void performDeleteProject();
      },
    });
  };

  const handleExportZip = async () => {
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/builder/export-zip', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: activeProject.name,
          framework: activeProject.framework,
          entryFile: activeProject.entryFile,
          files: activeProject.files,
        }),
      });
      if (!resp.ok) {
        const d = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'ZIP export failed.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeProject.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'nexora-app'}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Exported "${activeProject.name}" as downloadable ZIP with README & Deployment Guide.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP export failed.');
    }
  };

  const handleImportZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    try {
      const imported = await importZipToBuilderFiles(file);
      if (imported.length === 0) {
        throw new Error('No supported HTML/CSS/JS/TS/TSX/JSON source files found in ZIP.');
      }
      const hasTsx = imported.some((f) => f.path.endsWith('.tsx') || f.path.endsWith('.jsx'));
      const hasTs = imported.some((f) => f.path.endsWith('.ts'));
      const framework: BuilderFramework = hasTsx ? 'react-ts' : hasTs ? 'typescript' : 'html-js';
      const entry =
        imported.find((f) => f.path.endsWith('index.html'))?.path || imported[0].path;
      const newProj: BuilderProject = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.zip$/i, ''),
        framework,
        description: `Imported from ${file.name}`,
        entryFile: entry,
        files: imported,
        updatedAt: Date.now(),
      };
      setProjects((prev) => [newProj, ...prev]);
      setActiveProjectId(newProj.id);
      setStatusMsg(`Imported ${imported.length} files from "${file.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import ZIP archive.');
    }
  };

  const runBuilderAi = async (forcedMode?: typeof aiMode, forcedPrompt?: string) => {
    const modeToUse = forcedMode || aiMode;
    const promptToUse = (forcedPrompt ?? aiPrompt).trim();
    const errorText = [
      ...compiledPreview.compileErrors,
      ...consoleLogs.filter((c) => c.level === 'error').map((c) => c.text),
    ].join('\n');

    if (!promptToUse && modeToUse !== 'fix-error') {
      setErrorMsg('Enter an instruction for the AI Architect.');
      return;
    }

    setAiLoading(true);
    setErrorMsg('');
    setStatusMsg('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/builder/ai', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: modeToUse,
          prompt: promptToUse || 'Fix all current compile and runtime errors cleanly.',
          framework: activeProject.framework,
          activeFilePath: activeFile?.path || activeProject.entryFile,
          errorLog: errorText,
          files: activeProject.files,
          lang,
        }),
      });
      const data = (await resp.json()) as {
        summary?: string;
        explanation?: string;
        warnings?: string[];
        filesToUpsert?: BuilderFile[];
        filesToDelete?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

      const upserts = data.filesToUpsert || [];
      const deletes = new Set(data.filesToDelete || []);

      if (upserts.length > 0 || deletes.size > 0) {
        setUndoFilesSnapshot(activeProject.files.map((f) => ({ ...f })));
        updateActiveProject((proj) => {
          const map = new Map<string, string>();
          for (const f of proj.files) {
            if (!deletes.has(f.path)) map.set(f.path, f.content);
          }
          for (const u of upserts) {
            map.set(u.path, u.content);
          }
          const nextFiles = Array.from(map.entries()).map(([path, content]) => ({ path, content }));
          return { ...proj, files: nextFiles.length > 0 ? nextFiles : proj.files };
        });
        if (upserts[0]) {
          openFileInEditor(upserts[0].path);
        }
        triggerPreviewRefresh(true);
      }

      setAiReply({
        summary: data.summary || 'AI completed update.',
        explanation: data.explanation || '',
        changedFiles: upserts.map((u) => u.path),
        warnings: data.warnings || [],
      });
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI coding assistant failed.');
    } finally {
      setAiLoading(false);
    }
  };

  // Search filter across all project files
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const hits: Array<{ path: string; lineNo: number; snippet: string }> = [];
    for (const file of activeProject.files) {
      if (file.path.toLowerCase().includes(q)) {
        hits.push({ path: file.path, lineNo: 1, snippet: 'Filename match' });
      }
      const lines = file.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          hits.push({ path: file.path, lineNo: i + 1, snippet: lines[i].trim().slice(0, 72) });
          if (hits.length >= 40) return hits;
        }
      }
    }
    return hits;
  }, [activeProject.files, searchQuery]);

  // Organize files by folder
  const sortedFoldersAndFiles = useMemo(() => {
    const folders = new Set<string>();
    const sortedFiles = [...activeProject.files].sort((a, b) => a.path.localeCompare(b.path));
    for (const f of sortedFiles) {
      const parts = f.path.split('/');
      if (parts.length > 1) {
        folders.add(parts.slice(0, -1).join('/'));
      }
    }
    return { folders: Array.from(folders).sort(), sortedFiles };
  }, [activeProject.files]);

  const editorLines = useMemo(() => (activeFile?.content || '').split('\n'), [activeFile?.content]);

  return (
    <div className="space-y-4">
      {/* Top IDE Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <select
            aria-label="Active Builder Project"
            value={activeProject.id}
            onChange={(e) => {
              setActiveProjectId(e.target.value);
              setConsoleLogs([]);
              setRunNonce((n) => n + 1);
            }}
            className="min-h-[38px] max-w-[230px] px-3 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 truncate"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.framework})
              </option>
            ))}
          </select>

          {renamingProject ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={projectNameDraft}
                onChange={(e) => setProjectNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && projectNameDraft.trim()) {
                    updateActiveProject((p) => ({ ...p, name: projectNameDraft.trim() }));
                    setRenamingProject(false);
                  }
                }}
                className="min-h-[34px] px-2 text-xs rounded border border-blue-500 bg-slate-50 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => {
                  if (projectNameDraft.trim()) {
                    updateActiveProject((p) => ({ ...p, name: projectNameDraft.trim() }));
                  }
                  setRenamingProject(false);
                }}
                className="min-h-[34px] px-2 rounded bg-blue-600 text-white text-xs"
              >
                OK
              </button>
            </div>
          ) : (
            <button
              type="button"
              title="Rename Project"
              onClick={() => {
                setProjectNameDraft(activeProject.name);
                setRenamingProject(true);
              }}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowTemplateModal(true)}
            className="min-h-[38px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>New / Templates</span>
          </button>

          <button
            type="button"
            onClick={handleDuplicateProject}
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Duplicate
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSaveProject()}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>

          <label className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Import ZIP</span>
            <input type="file" accept=".zip" onChange={(e) => void handleImportZip(e)} className="hidden" />
          </label>

          <button
            type="button"
            onClick={() => void handleExportZip()}
            className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export ZIP</span>
          </button>

          <button
            type="button"
            onClick={() => setShowDeployModal(true)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Rocket className="w-3.5 h-3.5 text-blue-600" />
            <span>Deploy Guide</span>
          </button>

          <button
            type="button"
            title={t.common.delete}
            aria-label={t.common.delete}
            onClick={handleDeleteProject}
            className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Mobile Pane Switcher (< lg) */}
      <div className="lg:hidden grid grid-cols-4 gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
        {[
          { id: 'files' as const, label: 'Files', icon: Folder },
          { id: 'editor' as const, label: 'Code', icon: Code2 },
          { id: 'preview' as const, label: 'Preview', icon: Eye },
          { id: 'ai' as const, label: 'AI Code', icon: Sparkles },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setMobilePane(id);
              if (id === 'preview' || id === 'ai') setRightPane(id);
            }}
            className={`min-h-[40px] rounded-lg text-xs font-medium flex items-center justify-center gap-1 ${
              mobilePane === id
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Main 3-Pane IDE Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[620px]">
        {/* Left Explorer */}
        <aside
          className={`${
            mobilePane === 'files' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-3 flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
        >
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Explorer ({activeProject.files.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="New File"
                  onClick={() => setShowNewFileBar(showNewFileBar === 'file' ? null : 'file')}
                  className="min-h-[30px] min-w-[30px] rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="New Folder"
                  onClick={() => setShowNewFileBar(showNewFileBar === 'folder' ? null : 'folder')}
                  className="min-h-[30px] min-w-[30px] rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {showNewFileBar && (
              <div className="flex gap-1">
                <input
                  type="text"
                  value={newPathInput}
                  onChange={(e) => setNewPathInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateFileOrFolder();
                  }}
                  placeholder={showNewFileBar === 'folder' ? 'src/utils' : 'src/components/Card.tsx'}
                  className="flex-1 min-h-[32px] px-2 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                />
                <button
                  type="button"
                  onClick={handleCreateFileOrFolder}
                  className="min-h-[32px] px-2.5 rounded bg-blue-600 text-white text-xs font-medium"
                >
                  Add
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search across files..."
                className="w-full min-h-[34px] ps-8 pe-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1 text-xs">
            {searchResults ? (
              searchResults.length === 0 ? (
                <p className="text-slate-400 p-3 text-center">No matches found.</p>
              ) : (
                searchResults.map((hit, idx) => (
                  <button
                    key={`${hit.path}-${hit.lineNo}-${idx}`}
                    type="button"
                    onClick={() => openFileInEditor(hit.path)}
                    className="w-full text-start p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 space-y-0.5"
                  >
                    <div className="font-mono font-medium text-blue-600 dark:text-blue-400 truncate">
                      {hit.path}:{hit.lineNo}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">{hit.snippet}</div>
                  </button>
                ))
              )
            ) : (
              <>
                {sortedFoldersAndFiles.folders.map((folder) => {
                  const collapsed = Boolean(collapsedFolders[folder]);
                  return (
                    <button
                      key={`folder-${folder}`}
                      type="button"
                      onClick={() =>
                        setCollapsedFolders((p) => ({ ...p, [folder]: !p[folder] }))
                      }
                      className="w-full px-2 py-1.5 rounded-md text-start text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 font-mono"
                    >
                      {collapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      )}
                      {collapsed ? (
                        <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      ) : (
                        <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      )}
                      <span className="truncate">{folder}/</span>
                    </button>
                  );
                })}

                {sortedFoldersAndFiles.sortedFiles.map((file) => {
                  const parentDir = file.path.includes('/')
                    ? file.path.split('/').slice(0, -1).join('/')
                    : '';
                  if (parentDir && collapsedFolders[parentDir]) return null;
                  const active = file.path === activeFile?.path;
                  return (
                    <div
                      key={file.path}
                      className={`group flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {renamingPath === file.path ? (
                        <input
                          type="text"
                          value={renameValue}
                          autoFocus
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => handleConfirmRenameFile(file.path)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleConfirmRenameFile(file.path);
                            if (e.key === 'Escape') setRenamingPath(null);
                          }}
                          className="flex-1 min-h-[26px] px-1.5 text-xs font-mono rounded border border-blue-500 bg-white dark:bg-slate-900"
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openFileInEditor(file.path)}
                            className="flex-1 text-start flex items-center gap-1.5 min-w-0 font-mono"
                          >
                            <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            <span className="truncate">{file.path}</span>
                          </button>
                          <div className="flex items-center gap-0.5 opacity-90 lg:opacity-0 group-hover:opacity-100 shrink-0">
                            <button
                              type="button"
                              title={t.common.rename}
                              aria-label={`${t.common.rename} ${file.path}`}
                              onClick={() => {
                                setRenamingPath(file.path);
                                setRenameValue(file.path);
                              }}
                              className="min-h-[32px] min-w-[32px] rounded flex items-center justify-center hover:text-blue-600"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title={t.common.delete}
                              aria-label={`${t.common.delete} ${file.path}`}
                              onClick={() => handleDeleteFile(file.path)}
                              className="min-h-[32px] min-w-[32px] rounded flex items-center justify-center hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </aside>

        {/* Center Code Editor */}
        <section
          className={`${
            mobilePane === 'editor' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-4 flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
        >
          {/* Open File Tabs */}
          <div className="flex items-center overflow-x-auto border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-1.5 pt-1.5 gap-1">
            {openTabs.map((tabPath) => {
              const active = tabPath === activeFile?.path;
              return (
                <div
                  key={tabPath}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-t-lg text-xs font-mono shrink-0 border border-b-0 ${
                    active
                      ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <button type="button" onClick={() => setActiveFilePath(tabPath)} className="truncate max-w-[140px]">
                    {tabPath.split('/').pop()}
                  </button>
                  {openTabs.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Close ${tabPath}`}
                      onClick={() => {
                        setOpenTabs((prev) => {
                          const next = prev.filter((p) => p !== tabPath);
                          if (activeFilePath === tabPath && next[0]) setActiveFilePath(next[0]);
                          return next;
                        });
                      }}
                      className="text-slate-400 hover:text-red-500"
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Editor Toolbar */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
              {activeFile?.path || 'No file'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditorMode((m) => (m === 'edit' ? 'highlight' : 'edit'))}
                className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {editorMode === 'edit' ? 'Syntax View' : 'Edit Mode'}
              </button>
              <button
                type="button"
                disabled={!activeFile}
                onClick={() => {
                  if (!activeFile) return;
                  handleFileContentChange(formatCodeBasic(activeFile.path, activeFile.content));
                  setStatusMsg(`Formatted ${activeFile.path}.`);
                }}
                className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Format
              </button>
              <button
                type="button"
                disabled={!activeFile}
                onClick={() => {
                  if (!activeFile) return;
                  void navigator.clipboard.writeText(activeFile.content);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1400);
                }}
                className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCode ? t.common.copied : t.common.copy}</span>
              </button>
            </div>
          </div>

          {/* Code Surface (Strictly LTR for source code readability in all languages) */}
          <div dir="ltr" className="flex-1 bg-slate-950 text-slate-100 flex overflow-auto min-h-[420px] max-h-[600px]">
            <div className="py-3 px-2.5 text-end select-none text-[11px] font-mono leading-[20px] text-slate-500 border-e border-slate-800 bg-slate-950 shrink-0 tabular-nums">
              {editorLines.map((_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
            {editorMode === 'edit' ? (
              <textarea
                aria-label="Project source code editor"
                spellCheck={false}
                wrap="off"
                value={activeFile?.content || ''}
                onChange={(e) => handleFileContentChange(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    void handleSaveProject();
                    triggerPreviewRefresh(false);
                  }
                }}
                className="flex-1 bg-transparent text-slate-100 p-3 font-mono text-[12.5px] leading-[20px] resize-none focus:outline-none overflow-auto min-w-0"
              />
            ) : (
              <pre className="flex-1 p-3 font-mono text-[12.5px] leading-[20px] overflow-auto">
                {editorLines.map((ln, idx) => (
                  <div key={idx}>{renderHighlightedLine(ln, activeFile?.path || '')}</div>
                ))}
              </pre>
            )}
          </div>
        </section>

        {/* Right Live Preview / Console / AI Architect */}
        <section
          className={`${
            mobilePane === 'preview' || mobilePane === 'ai' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-5 flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
        >
          {/* Switcher + Run Controls */}
          <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setRightPane('preview')}
                className={`min-h-[32px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  rightPane === 'preview'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Live Preview</span>
              </button>
              <button
                type="button"
                onClick={() => setRightPane('ai')}
                className={`min-h-[32px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  rightPane === 'ai'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                <span>AI Architect</span>
              </button>
            </div>

            {rightPane === 'preview' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title="Run / Restart"
                  onClick={() => triggerPreviewRefresh(true)}
                  className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1"
                >
                  <Play className="w-3 h-3" />
                  <span>Run</span>
                </button>
                <button
                  type="button"
                  title="Stop Preview"
                  onClick={() => setIsRunning(false)}
                  className="min-h-[32px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  <Square className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Refresh"
                  onClick={() => triggerPreviewRefresh(false)}
                  className="min-h-[32px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
                <div className="hidden sm:flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                  {[
                    { id: 'desktop' as const, icon: Laptop },
                    { id: 'tablet' as const, icon: Tablet },
                    { id: 'mobile' as const, icon: Smartphone },
                  ].map(({ id, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-label={`${id} viewport`}
                      onClick={() => setViewportMode(id)}
                      className={`min-h-[30px] px-2 ${
                        viewportMode === id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {rightPane === 'preview' ? (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 bg-slate-100 dark:bg-slate-950 p-2 flex justify-center overflow-auto min-h-[360px]">
                {isRunning ? (
                  needsReactRuntime && !reactBundleScript ? (
                    <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Loading React sandbox runtime...</span>
                    </div>
                  ) : (
                    <iframe
                      ref={iframeRef}
                      key={activeRunId}
                      title={`${activeProject.name} Sandboxed Preview`}
                      sandbox="allow-scripts"
                      srcDoc={compiledPreview.html}
                      style={{
                        width:
                          viewportMode === 'mobile'
                            ? '375px'
                            : viewportMode === 'tablet'
                              ? '768px'
                              : '100%',
                      }}
                      className="h-full min-h-[380px] bg-white rounded-lg border border-slate-300 dark:border-slate-700 shadow-sm transition-all"
                    />
                  )
                ) : (
                  <div className="flex items-center justify-center text-xs text-slate-500">
                    Preview stopped. Click Run to start sandboxed preview.
                  </div>
                )}
              </div>

              {/* Console & Errors Bar */}
              <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100">
                <div className="px-3 py-1.5 flex items-center justify-between text-xs border-b border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowConsole((v) => !v)}
                    className="inline-flex items-center gap-2 font-mono"
                  >
                    <Terminal className="w-3.5 h-3.5 text-slate-400" />
                    <span>Console ({consoleLogs.length})</span>
                    {errorCount > 0 && (
                      <span className="text-red-400 font-semibold">
                        · {errorCount} error(s)
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    {errorCount > 0 && (
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={() => {
                          setRightPane('ai');
                          void runBuilderAi('fix-error', 'Fix all runtime and syntax errors.');
                        }}
                        className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>Fix Errors with AI</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConsoleLogs([])}
                      className="text-[11px] text-slate-400 hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                {(showConsole || errorCount > 0) && (
                  <div dir="ltr" className="max-h-36 overflow-y-auto p-2 space-y-1 font-mono text-[11px]">
                    {compiledPreview.compileErrors.map((ce, i) => (
                      <div key={`ce-${i}`} className="text-red-400 break-words">
                        [Build] {ce}
                      </div>
                    ))}
                    {consoleLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className={`break-words ${
                          entry.level === 'error'
                            ? 'text-red-400'
                            : entry.level === 'warn'
                              ? 'text-amber-300'
                              : 'text-slate-300'
                        }`}
                      >
                        [{entry.level}] {entry.text}
                      </div>
                    ))}
                    {compiledPreview.compileErrors.length === 0 && consoleLogs.length === 0 && (
                      <div className="text-slate-500">No console messages yet.</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* AI Coding Assistant Panel */
            <div className="flex-1 p-4 flex flex-col gap-3 overflow-y-auto text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {[
                  { id: 'generate' as const, label: 'Build App' },
                  { id: 'edit' as const, label: 'Modify Code' },
                  { id: 'improve-ui' as const, label: 'Improve UI' },
                  { id: 'fix-error' as const, label: 'Fix Errors' },
                  { id: 'explain' as const, label: 'Explain Code' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAiMode(m.id)}
                    className={`min-h-[34px] px-2 rounded-lg border font-medium ${
                      aiMode === m.id
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  'Add dark mode toggle & localStorage save',
                  'Make layout fully mobile responsive',
                  'Add search bar & filter buttons',
                  'Convert interface to Urdu RTL',
                ].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setAiPrompt(chip)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-[11px] text-slate-600 dark:text-slate-300"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder={
                  aiMode === 'explain'
                    ? 'Ask about how any file or function works...'
                    : 'Describe the app, feature, UI improvement, or bug fix (English, Urdu, or Arabic)...'
                }
                className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() => void runBuilderAi()}
                  className="flex-1 min-h-[40px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium inline-flex items-center justify-center gap-2"
                >
                  {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>{aiLoading ? 'Writing Project Files...' : 'Apply with AI'}</span>
                </button>
                {undoFilesSnapshot && (
                  <button
                    type="button"
                    onClick={() => {
                      updateActiveProject((p) => ({ ...p, files: undoFilesSnapshot }));
                      setUndoFilesSnapshot(null);
                      triggerPreviewRefresh(true);
                      setStatusMsg('Reverted last AI code change.');
                    }}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Undo AI</span>
                  </button>
                )}
              </div>

              {aiReply && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 space-y-2">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{aiReply.summary}</p>
                  {aiReply.changedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {aiReply.changedFiles.map((fPath) => (
                        <button
                          key={fPath}
                          type="button"
                          onClick={() => openFileInEditor(fPath)}
                          className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-mono text-[11px]"
                        >
                          {fPath}
                        </button>
                      ))}
                    </div>
                  )}
                  {aiReply.explanation && (
                    <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {aiReply.explanation}
                    </p>
                  )}
                  {aiReply.warnings.map((w, idx) => (
                    <p key={idx} className="text-amber-600 dark:text-amber-300">
                      Note: {w}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Templates & New Project Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Create New App / Website from Template
              </h3>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                {t.common.close}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {BUILDER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    const proj = createProjectFromTemplate(tpl.id);
                    setProjects((prev) => [proj, ...prev]);
                    setActiveProjectId(proj.id);
                    setOpenTabs(proj.files.slice(0, 3).map((f) => f.path));
                    setActiveFilePath(proj.files[0]?.path || 'index.html');
                    setConsoleLogs([]);
                    setRunNonce((n) => n + 1);
                    setShowTemplateModal(false);
                    setStatusMsg(`Created "${proj.name}" from template.`);
                  }}
                  className="text-start p-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-blue-500 space-y-1.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </span>
                    <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                      {tpl.framework}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{tpl.description}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Deployment Preparation & Guide Modal */}
      {showDeployModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Deployment Preparation — {activeProject.name}
            </h3>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
              <p>
                <strong>Project Stack:</strong> {activeProject.framework === 'react-ts' ? 'React 19 + TypeScript' : activeProject.framework === 'typescript' ? 'TypeScript Web App' : 'Static HTML / CSS / JavaScript'} · Entry: <span className="font-mono">{activeProject.entryFile}</span>
              </p>
              <p>
                <strong>Deployment Status:</strong> Built &amp; previewed safely inside local browser sandbox. External live domain hosting is not connected automatically; download your clean ZIP to deploy on Vercel, Netlify, Cloudflare Pages, or Cloud Run.
              </p>
              <ul className="list-disc ps-5 space-y-1">
                <li>Clicking <strong>Export ZIP</strong> automatically bundles all {activeProject.files.length} project file(s) plus a ready-to-use <span className="font-mono">README.md</span> deployment guide.</li>
                <li>If your generated app calls paid APIs or databases, host those endpoints on your backend server and keep keys in server <span className="font-mono">.env</span> variables.</li>
              </ul>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleExportZip()}
                className="flex-1 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Download Production ZIP</span>
              </button>
              <button
                type="button"
                onClick={() => setShowDeployModal(false)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || t.common.confirm}
        message={pendingConfirm?.message || t.common.confirmDelete}
        confirmLabel={t.common.confirm}
        cancelLabel={t.common.cancel}
        destructive={pendingConfirm?.destructive ?? true}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const run = pendingConfirm?.action;
          setPendingConfirm(null);
          run?.();
        }}
      />
    </div>
  );
};
