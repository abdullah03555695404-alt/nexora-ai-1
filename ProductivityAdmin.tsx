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
  const [itemKind, setItemKind] = useState<'note' | 'task'>('note');
  const [titleInput, setTitleInput] = useState('');
  const [contentInput, setContentInput] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [extracting, setExtracting] = useState(false);

  // Files state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFile, setSelectedFile] = useState<WorkspaceItem | null>(null);

  // Auth & Admin state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [adminStatus, setAdminStatus] = useState<{
    envConfigured: boolean;
    claimed: boolean;
    needsSetup: boolean;
  } | null>(null);
  const [adminOverview, setAdminOverview] = useState<{
    users: Array<{
      id: string;
      email: string;
      name: string;
      role: string;
      status?: 'active' | 'disabled';
      daily_limit_override?: number | null;
      requests24h?: number;
      created_at: number;
    }>;
    logs: Array<{
      id: number;
      actor_key: string;
      route: string;
      provider: string;
      model: string;
      status: number;
      latency_ms: number;
      created_at: number;
    }>;
    counts: {
      users: number;
      threads: number;
      items: number;
      builderProjects?: number;
      websiteProjects?: number;
      requests24h: number;
    };
    database?: {
      integrityOk: boolean;
      walMode: string;
      dbSizeBytes: number;
      backups: Array<{ fileName: string; sizeBytes: number; createdAt: number }>;
    };
    security?: {
      sessionCookieHttpOnly: boolean;
      wsOriginChecked: boolean;
      wsSingleUseTicket: boolean;
      rbacEnforced: boolean;
      adminPasscodeConfigured: boolean;
      paidMediaEnabled: boolean;
    };
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, string>>({});
  const [sourceFiles, setSourceFiles] = useState<Array<{ path: string; bytes: number; content: string }> | null>(null);
  const [selectedSourcePath, setSelectedSourcePath] = useState('');
  const [loadingSource, setLoadingSource] = useState(false);
  const [copiedSource, setCopiedSource] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    action: () => void;
  } | null>(null);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [providerTestResults, setProviderTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; message: string }>
  >({});

  const loadAdminOverview = () => {
    if (user?.role !== 'admin') {
      setAdminOverview(null);
      return;
    }
    apiFetch('/api/admin/overview', {}, authToken)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setAdminOverview(d);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (section !== 'admin') return;
    apiFetch('/api/auth/admin-status', {}, authToken)
      .then((r) => r.json())
      .then((d) => setAdminStatus(d))
      .catch(() => {});

    if (user?.role === 'admin') {
      apiFetch('/api/admin/overview', {}, authToken)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setAdminOverview(d);
        })
        .catch(() => {});
    } else {
      setAdminOverview(null);
    }
  }, [section, authToken, user?.role]);

  const handleAddNoteOrTask = () => {
    if (!titleInput.trim()) return;
    onSaveItem({
      id: crypto.randomUUID(),
      kind: itemKind,
      title: titleInput.trim(),
      content: contentInput.trim(),
      meta: {
        done: false,
        priority,
      },
      updatedAt: Date.now(),
    });
    setTitleInput('');
    setContentInput('');
  };

  const extractTasksFromNote = async (note: WorkspaceItem) => {
    setExtracting(true);
    setErrorMsg('');
    try {
      const resp = await apiFetch(
        '/api/ai/module',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            module: 'notes',
            action: 'extract-tasks',
            contextText: `${note.title}\n${note.content}`,
            lang,
          }),
        },
        authToken
      );
      const data = (await resp.json()) as {
        tasks?: Array<{ title: string; priority?: string }>;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Task extraction failed.');
      for (const task of data.tasks || []) {
        const p = task.priority === 'high' || task.priority === 'low' ? task.priority : 'medium';
        onSaveItem({
          id: crypto.randomUUID(),
          kind: 'task',
          title: task.title,
          content: `From note: ${note.title}`,
          meta: { done: false, priority: p },
          updatedAt: Date.now(),
        });
      }
      onRefreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to extract tasks.');
    } finally {
      setExtracting(false);
    }
  };

  if (section === 'notes') {
    const notesAndTasks = items.filter((i) => i.kind === 'note' || i.kind === 'task');
    return (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(['note', 'task'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setItemKind(k)}
                className={`flex-1 min-h-[38px] text-xs font-medium rounded-md capitalize ${
                  itemKind === k
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {k === 'note' ? 'New Note' : 'New Task'}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder={itemKind === 'note' ? 'Note title...' : 'Task description...'}
            className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          />

          {itemKind === 'task' && (
            <select
              aria-label="Task priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high')}
              className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High Priority</option>
            </select>
          )}

          <textarea
            rows={5}
            value={contentInput}
            onChange={(e) => setContentInput(e.target.value)}
            placeholder="Details or meeting notes..."
            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          />

          {errorMsg && (
            <p className="text-xs text-red-600 dark:text-red-400">{errorMsg}</p>
          )}

          <button
            type="button"
            onClick={handleAddNoteOrTask}
            disabled={!titleInput.trim()}
            className="w-full min-h-[44px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>Save {itemKind === 'note' ? 'Note' : 'Task'}</span>
          </button>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.nav.notes}
          </h3>

          {notesAndTasks.length === 0 ? (
            <p className="text-sm text-slate-400 py-8 text-center">{t.common.noItems}</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {notesAndTasks.map((item) => (
                <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    {item.kind === 'task' && (
                      <button
                        type="button"
                        aria-label="Toggle task"
                        onClick={() =>
                          onSaveItem({
                            ...item,
                            meta: { ...item.meta, done: !item.meta.done },
                            updatedAt: Date.now(),
                          })
                        }
                        className="mt-0.5 text-blue-600 dark:text-blue-400 shrink-0"
                      >
                        {item.meta.done ? (
                          <CheckSquare className="w-5 h-5" />
                        ) : (
                          <Square className="w-5 h-5" />
                        )}
                      </button>
                    )}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium ${
                          item.meta.done
                            ? 'line-through text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {item.title}
                      </p>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                        <span className="capitalize">{item.kind}</span>
                        {item.meta.priority && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{item.meta.priority}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {new Date(item.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      {item.content && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap">
                          {item.content}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.kind === 'note' && (
                      <button
                        type="button"
                        disabled={extracting}
                        onClick={() => void extractTasksFromNote(item)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                        <span>Extract Tasks</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={t.common.delete}
                      onClick={() =>
                        setPendingConfirm({
                          title: `${t.common.delete}: ${item.title}`,
                          message: `${t.common.confirmDelete} ("${item.title}")`,
                          action: () => onDeleteItem(item.id),
                        })
                      }
                      className="min-h-[32px] min-w-[32px] flex items-center justify-center text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || t.common.confirm}
        message={pendingConfirm?.message || t.common.confirmDelete}
        confirmLabel={t.common.confirm}
        cancelLabel={t.common.cancel}
        destructive
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const run = pendingConfirm?.action;
          setPendingConfirm(null);
          run?.();
        }}
      />
      </>
    );
  }

  if (section === 'files') {
    const filtered = items.filter((item) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q)
      );
    });

    const exportJsonBackup = () => {
      let builderState: unknown = null;
      let builderProjects: unknown[] = [];
      let websiteProjects: unknown[] = [];
      try {
        const rawActive = localStorage.getItem('nexora_builder_state_v1');
        if (rawActive) builderState = JSON.parse(rawActive) as unknown;
      } catch {
        // Ignore invalid local builder state
      }
      try {
        const rawB = localStorage.getItem('nexora_builder_projects_v1');
        const parsedB = rawB ? (JSON.parse(rawB) as unknown) : [];
        if (Array.isArray(parsedB)) builderProjects = parsedB;
      } catch {
        // Ignore invalid local builder data
      }
      try {
        const rawW = localStorage.getItem('nexora_website_projects_v1');
        const parsedW = rawW ? (JSON.parse(rawW) as unknown) : [];
        if (Array.isArray(parsedW)) websiteProjects = parsedW;
      } catch {
        // Ignore invalid local website data
      }

      const blob = new Blob(
        [
          JSON.stringify(
            {
              exportedAt: Date.now(),
              version: 3,
              items,
              threads,
              builderState,
              builderProjects,
              websiteProjects,
            },
            null,
            2
          ),
        ],
        {
          type: 'application/json',
        }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nexora-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(
        `Exported ${items.length} file(s)/note(s), ${threads.length} chat(s)${builderState ? ', active Builder project' : ''}, ${builderProjects.length} app(s), and ${websiteProjects.length} website(s).`
      );
    };

    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.common.searchPlaceholder}
            className="min-h-[40px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 w-full sm:w-72"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={exportJsonBackup}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-4 h-4" />
              <span>Export JSON Backup</span>
            </button>
            <label className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
              <FolderUp className="w-4 h-4" />
              <span>Import JSON Backup</span>
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setErrorMsg('');
                  setStatusMsg('');
                  try {
                    const parsed = JSON.parse(await file.text()) as {
                      items?: WorkspaceItem[];
                      threads?: ChatThread[];
                      builderState?: unknown;
                      builderProjects?: unknown[];
                      websiteProjects?: unknown[];
                    };
                    if (
                      !Array.isArray(parsed.items) &&
                      !Array.isArray(parsed.threads) &&
                      !parsed.builderState &&
                      !Array.isArray(parsed.builderProjects) &&
                      !Array.isArray(parsed.websiteProjects)
                    ) {
                      throw new Error('Backup contains no supported NEXORA records.');
                    }
                    onImportBackup(parsed);
                    setStatusMsg(
                      `Restored ${Array.isArray(parsed.items) ? parsed.items.length : 0} item(s), ${Array.isArray(parsed.threads) ? parsed.threads.length : 0} chat(s)${parsed.builderState ? ', active Builder project' : ''}, ${Array.isArray(parsed.builderProjects) ? parsed.builderProjects.length : 0} app(s), and ${Array.isArray(parsed.websiteProjects) ? parsed.websiteProjects.length : 0} website(s).`
                    );
                  } catch {
                    setErrorMsg('Invalid JSON backup file.');
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
            {statusMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 divide-y divide-slate-200 dark:divide-slate-800 max-h-[480px] overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="text-sm text-slate-400 py-8 text-center">{t.common.noItems}</p>
            ) : (
              filtered.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedFile(item)}
                    className="text-start min-w-0 flex-1"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {item.kind} · {new Date(item.updatedAt).toLocaleDateString()}
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={t.common.delete}
                    onClick={() =>
                      setPendingConfirm({
                        title: `${t.common.delete}: ${item.title}`,
                        message: `${t.common.confirmDelete} ("${item.title}")`,
                        action: () => {
                          onDeleteItem(item.id);
                          if (selectedFile?.id === item.id) setSelectedFile(null);
                        },
                      })
                    }
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            {selectedFile ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedFile.title}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([selectedFile.content], { type: 'text/markdown' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${selectedFile.title.slice(0, 32).replace(/\s+/g, '_')}.md`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download .md</span>
                  </button>
                </div>
                <div className="text-sm whitespace-pre-wrap break-words max-h-[380px] overflow-y-auto text-slate-700 dark:text-slate-200">
                  {selectedFile.content || 'Empty file.'}
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-400 py-16 text-center">
                Select a saved file on the left to inspect or export it.
              </p>
            )}
          </div>
        </div>

        <ConfirmModal
          open={Boolean(pendingConfirm)}
          title={pendingConfirm?.title || t.common.confirm}
          message={pendingConfirm?.message || t.common.confirmDelete}
          confirmLabel={t.common.confirm}
          cancelLabel={t.common.cancel}
          destructive
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => {
            const run = pendingConfirm?.action;
            setPendingConfirm(null);
            run?.();
          }}
        />
      </div>
    );
  }

  // Admin & Account workspace
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    try {
      const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const resp = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          authMode === 'login' ? { email, password } : { email, name, password }
        ),
      });
      const data = (await resp.json()) as {
        token?: string;
        user?: UserProfile;
        error?: string;
      };
      if (!resp.ok || !data.user) {
        throw new Error(data.error || 'Authentication failed.');
      }
      onAuthSuccess(data.token || null, data.user);
      setPassword('');
      setStatusMsg(`Signed in as ${data.user.email} (${data.user.role}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication error.');
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setErrorMsg('');
    setStatusMsg('');
    try {
      const resp = await apiFetch(
        '/api/auth/claim-admin',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        },
        authToken
      );
      const data = (await resp.json()) as { user?: UserProfile; error?: string };
      if (!resp.ok || !data.user) throw new Error(data.error || 'Unable to claim admin.');
      onAuthSuccess(authToken, data.user);
      setPasscode('');
      setStatusMsg('Administrator access verified.');
      onRefreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Admin verification error.');
    }
  };

  const downloadProjectZip = async () => {
    if (!user || user.role !== 'admin') {
      setErrorMsg('Sign in and verify Administrator passcode first to download the full source ZIP.');
      return;
    }
    setErrorMsg('');
    setStatusMsg('');
    setDownloadingZip(true);
    try {
      const resp = await apiFetch('/api/admin/export-zip', {}, authToken);
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: 'Export failed' }));
        throw new Error(err.error || 'Export failed');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'NEXORA_AI_FINAL_UPGRADED.zip';
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg('NEXORA_AI_FINAL_UPGRADED.zip downloaded (secrets, node_modules, and database excluded).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP export failed');
    } finally {
      setDownloadingZip(false);
    }
  };

  const loadSourceBrowser = async () => {
    if (!user || user.role !== 'admin') {
      setErrorMsg('Sign in and verify Administrator passcode first to browse the complete source code.');
      return;
    }
    if (sourceFiles) {
      setSourceFiles(null);
      return;
    }
    setErrorMsg('');
    setLoadingSource(true);
    try {
      const resp = await apiFetch('/api/admin/source-files', {}, authToken);
      const data = (await resp.json()) as {
        files?: Array<{ path: string; bytes: number; content: string }>;
        error?: string;
      };
      if (!resp.ok || !data.files) {
        throw new Error(data.error || 'Failed to load source files.');
      }
      setSourceFiles(data.files);
      setSelectedSourcePath(data.files[0]?.path || '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load source files.');
    } finally {
      setLoadingSource(false);
    }
  };

  const handleTestProvider = async (providerId: string) => {
    if (!user || user.role !== 'admin') {
      setErrorMsg('Sign in and verify Administrator passcode to run live provider tests.');
      return;
    }
    setTestingProviderId(providerId);
    setErrorMsg('');
    try {
      const resp = await apiFetch(
        `/api/providers/${encodeURIComponent(providerId)}/test`,
        { method: 'POST' },
        authToken
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        latencyMs?: number;
        message?: string;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setProviderTestResults((prev) => ({
        ...prev,
        [providerId]: {
          ok: Boolean(data.ok),
          latencyMs: Number(data.latencyMs || 0),
          message: data.message || (data.ok ? 'Connected' : 'Failed'),
        },
      }));
    } catch (err) {
      setProviderTestResults((prev) => ({
        ...prev,
        [providerId]: {
          ok: false,
          latencyMs: 0,
          message: err instanceof Error ? err.message : 'Test failed',
        },
      }));
    } finally {
      setTestingProviderId(null);
      onRefreshStatus();
    }
  };

  const handleUpdateAdminUser = async (
    targetUserId: string,
    payload: { role?: 'member' | 'admin'; status?: 'active' | 'disabled'; dailyLimitOverride?: number | null }
  ) => {
    setUpdatingUserId(targetUserId);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const apiPayload: Record<string, unknown> = {};
      if (payload.role !== undefined) apiPayload.role = payload.role;
      if (payload.status !== undefined) apiPayload.status = payload.status;
      if (payload.dailyLimitOverride !== undefined) {
        apiPayload.daily_limit_override = payload.dailyLimitOverride;
      }
      const resp = await apiFetch(
        `/api/admin/users/${encodeURIComponent(targetUserId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(apiPayload),
        },
        authToken
      );
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setStatusMsg('User permissions and quota updated.');
      loadAdminOverview();
      onRefreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update user.');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateVerifiedBackup = async () => {
    setCreatingBackup(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const resp = await apiFetch('/api/admin/backup', { method: 'POST' }, authToken);
      const data = (await resp.json()) as {
        backup?: {
          fileName?: string;
          sizeBytes?: number;
          integrityOk?: boolean;
        };
        fileName?: string;
        sizeBytes?: number;
        integrityCheck?: string;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      const b = data.backup;
      const fileName = b?.fileName || data.fileName || 'nexora_backup.db';
      const sizeBytes = b?.sizeBytes ?? data.sizeBytes ?? 0;
      const integrityLabel =
        b?.integrityOk === true
          ? 'ok'
          : b?.integrityOk === false
            ? 'failed'
            : data.integrityCheck || 'ok';
      setStatusMsg(
        `Verified SQLite backup created: ${fileName} (${Math.round(sizeBytes / 1024)} KB · integrity: ${integrityLabel}).`
      );
      loadAdminOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Database backup failed.');
    } finally {
      setCreatingBackup(false);
    }
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Account & Admin Auth Card */}
        <div className="lg:col-span-5 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {user ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {user.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {user.email} · Role: {user.role}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t.common.signOut}</span>
                </button>
              </div>

              {user.role !== 'admin' && (
                <form onSubmit={handleClaimAdmin} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-blue-600" />
                    <span>
                      {adminStatus?.needsSetup
                        ? 'First-Run Admin Setup'
                        : 'Verify Administrator Passcode'}
                    </span>
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {adminStatus?.needsSetup
                      ? 'Choose an initial administrator passcode (stored hashed in SQLite).'
                      : 'Enter your administrator passcode to unlock user logs and ZIP export.'}
                  </p>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Admin passcode (min 6 chars)"
                    className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    className="w-full min-h-[42px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium"
                  >
                    {adminStatus?.needsSetup ? 'Claim Admin Access' : 'Unlock Admin'}
                  </button>
                </form>
              )}
            </div>
          ) : (
            <form onSubmit={handleAuthSubmit} className="space-y-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['login', 'register'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setAuthMode(m)}
                    className={`flex-1 min-h-[38px] text-xs font-medium rounded-md ${
                      authMode === m
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {m === 'login' ? t.common.signIn : t.common.register}
                  </button>
                ))}
              </div>

              {authMode === 'register' && (
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <button
                type="submit"
                className="w-full min-h-[44px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
              >
                {authMode === 'login' ? t.common.signIn : t.common.register}
              </button>
            </form>
          )}
        </div>

        {/* Provider & Architecture / Merge Export Card */}
        <div className="lg:col-span-7 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Server Providers & Merge Export
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily usage: {platformStatus?.dailyUsed ?? 0} / {platformStatus?.limits.perDay ?? 40} requests
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadSourceBrowser()}
                disabled={loadingSource}
                className="min-h-[42px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-2"
              >
                <Code2 className="w-4 h-4" />
                <span>
                  {loadingSource ? t.common.loading : sourceFiles ? 'Hide Source Code' : 'Browse Source Code'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void downloadProjectZip()}
                disabled={downloadingZip}
                className={`min-h-[42px] px-4 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                  user?.role === 'admin'
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <FileArchive className="w-4 h-4" />
                <span>{downloadingZip ? t.common.loading : t.common.downloadCompleteZip}</span>
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Downloads <span className="font-mono">NEXORA_AI_FINAL_UPGRADED.zip</span> including <span className="font-mono">MASTER_HANDOFF.md</span>, <span className="font-mono">README.md</span>, <span className="font-mono">DEPLOYMENT.md</span>, <span className="font-mono">Dockerfile</span>, <span className="font-mono">.env.example</span>, <span className="font-mono">server/</span>, and <span className="font-mono">src/</span> while excluding real API keys, <span className="font-mono">data/*.db</span>, and <span className="font-mono">node_modules</span>.
            {user?.role !== 'admin' && ' (Requires Admin role on the left card.)'}
          </p>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {(platformStatus?.providers || []).map((p) => {
              const res = providerTestResults[p.id];
              const stateTextColor =
                p.status === 'connected' || p.status === 'configured' || p.status === 'available'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : p.status === 'temporarily_limited'
                    ? 'text-amber-600 dark:text-amber-400'
                    : p.status === 'invalid_credentials'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-500 dark:text-slate-400';

              return (
                <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-medium text-slate-800 dark:text-slate-200">{p.label}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className={`font-medium ${stateTextColor}`}>
                        {p.statusLabel || (p.configured ? 'Configured' : 'Not configured')}
                      </span>
                      {p.defaultModel && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">{p.defaultModel}</span>
                        </>
                      )}
                      {typeof p.cooldownRemainingSec === 'number' && p.cooldownRemainingSec > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                            Cooldown {p.cooldownRemainingSec}s
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">{p.note}</p>
                    {p.lastError && !res && (
                      <p className="text-red-600 dark:text-red-400 mt-0.5 truncate">{p.lastError}</p>
                    )}
                    {res && (
                      <span
                        className={`block mt-0.5 font-mono tabular-nums ${
                          res.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {res.message} · {res.latencyMs}ms
                      </span>
                    )}
                  </div>
                  {user?.role === 'admin' && (
                    <button
                      type="button"
                      disabled={testingProviderId === p.id}
                      onClick={() => void handleTestProvider(p.id)}
                      className="min-h-[32px] px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      {testingProviderId === p.id ? t.common.loading : 'Test Connection'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Modular Architecture Map (Ready to Merge)
            </h4>
            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {(platformStatus?.architecture || []).map((item) => (
                <div key={item.path} className="py-1.5 flex items-center justify-between gap-3">
                  <span className="font-mono text-blue-600 dark:text-blue-400 truncate">
                    {item.path}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 text-end truncate">
                    {item.role}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Admin Telemetry, Database Backups, Security & Users (visible only to verified Admin) */}
      {adminOverview && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              {[
                { label: 'Users', val: adminOverview.counts.users },
                { label: 'Threads', val: adminOverview.counts.threads },
                { label: 'Saved Items', val: adminOverview.counts.items },
                { label: 'App Projects', val: adminOverview.counts.builderProjects ?? 0 },
                { label: 'Websites', val: adminOverview.counts.websiteProjects ?? 0 },
                { label: 'Requests (24h)', val: adminOverview.counts.requests24h },
              ].map((stat) => (
                <div key={stat.label}>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {stat.val}
                  </p>
                </div>
              ))}
            </div>

            {/* Database WAL Integrity, Backups & Security Posture */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-b border-slate-200 dark:border-slate-800 pb-5 text-xs">
              {adminOverview.database && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-semibold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Database className="w-4 h-4 text-blue-600" />
                      <span>SQLite Database & Verified Backups</span>
                    </h4>
                    <button
                      type="button"
                      disabled={creatingBackup}
                      onClick={() => void handleCreateVerifiedBackup()}
                      className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <HardDrive className="w-3.5 h-3.5" />
                      <span>{creatingBackup ? 'Backing up...' : 'Create Verified Backup'}</span>
                    </button>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                    Journal: <span className="font-mono uppercase">{adminOverview.database.walMode}</span>
                    {' · '}
                    Integrity:{' '}
                    <span
                      className={
                        adminOverview.database.integrityOk
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'text-red-600 dark:text-red-400 font-medium'
                      }
                    >
                      {adminOverview.database.integrityOk ? 'ok' : 'failed'}
                    </span>
                    {' · '}
                    Size: <span className="font-mono">{Math.round(adminOverview.database.dbSizeBytes / 1024)} KB</span>
                  </p>
                  <div className="max-h-32 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg px-3">
                    {adminOverview.database.backups.length === 0 ? (
                      <p className="py-2.5 text-slate-400">No backups recorded yet.</p>
                    ) : (
                      adminOverview.database.backups.map((b) => (
                        <div key={b.fileName} className="py-1.5 flex items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="truncate">{b.fileName}</span>
                          <span className="text-slate-500 shrink-0">{Math.round(b.sizeBytes / 1024)} KB</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {adminOverview.security && (
                <div className="space-y-2.5">
                  <h4 className="font-semibold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>Security Posture</span>
                  </h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg px-3">
                    {[
                      { label: 'HttpOnly Session Cookies', on: adminOverview.security.sessionCookieHttpOnly },
                      { label: 'WebSocket Origin Validation', on: adminOverview.security.wsOriginChecked },
                      { label: 'Single-Use WS Tickets', on: adminOverview.security.wsSingleUseTicket },
                      { label: 'Server RBAC & Ownership Checks', on: adminOverview.security.rbacEnforced },
                      { label: 'Env Admin Passcode Set', on: adminOverview.security.adminPasscodeConfigured },
                      { label: 'Paid Gemini Media Enabled', on: adminOverview.security.paidMediaEnabled },
                    ].map((row) => (
                      <div key={row.label} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-300">{row.label}</span>
                        <span
                          className={`font-mono ${
                            row.on
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {row.on ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User Management Table */}
            <div className="space-y-2 border-b border-slate-200 dark:border-slate-800 pb-5">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                User Access & Daily Quota Management
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead>
                    <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-2 text-start font-medium">User</th>
                      <th className="py-2 text-start font-medium">Role</th>
                      <th className="py-2 text-start font-medium">Status</th>
                      <th className="py-2 text-end font-medium">24h</th>
                      <th className="py-2 text-end font-medium">Daily Limit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {adminOverview.users.map((u) => {
                      const isSelf = u.id === user?.id;
                      const quotaVal =
                        quotaDrafts[u.id] !== undefined
                          ? quotaDrafts[u.id]
                          : u.daily_limit_override != null
                            ? String(u.daily_limit_override)
                            : '';
                      return (
                        <tr key={u.id} className="h-11">
                          <td className="py-1.5 pe-2">
                            <div className="font-medium text-slate-900 dark:text-slate-100">{u.name}</div>
                            <div className="text-slate-500 dark:text-slate-400 font-mono">{u.email}</div>
                          </td>
                          <td className="py-1.5 pe-2">
                            <select
                              aria-label={`Role for ${u.email}`}
                              disabled={updatingUserId === u.id || isSelf}
                              value={u.role}
                              onChange={(e) =>
                                void handleUpdateAdminUser(u.id, {
                                  role: e.target.value as 'member' | 'admin',
                                })
                              }
                              className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
                            >
                              <option value="member">member</option>
                              <option value="admin">admin</option>
                            </select>
                          </td>
                          <td className="py-1.5 pe-2">
                            <button
                              type="button"
                              disabled={updatingUserId === u.id || isSelf}
                              onClick={() =>
                                void handleUpdateAdminUser(u.id, {
                                  status: u.status === 'disabled' ? 'active' : 'disabled',
                                })
                              }
                              className={`min-h-[30px] px-2.5 rounded border text-xs font-medium disabled:opacity-50 cursor-pointer ${
                                u.status === 'disabled'
                                  ? 'border-red-300 dark:border-red-800 text-red-600 dark:text-red-400'
                                  : 'border-emerald-300 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {u.status === 'disabled' ? 'disabled' : 'active'}
                            </button>
                          </td>
                          <td className="py-1.5 pe-2 text-end font-mono tabular-nums">
                            {u.requests24h ?? 0}
                          </td>
                          <td className="py-1.5 text-end">
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={1}
                                max={10000}
                                placeholder="Default"
                                aria-label={`Daily quota for ${u.email}`}
                                value={quotaVal}
                                onChange={(e) =>
                                  setQuotaDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                                }
                                className="w-20 min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-end font-mono tabular-nums"
                              />
                              <button
                                type="button"
                                disabled={updatingUserId === u.id}
                                onClick={() =>
                                  void handleUpdateAdminUser(u.id, {
                                    dailyLimitOverride: quotaVal.trim() ? Number(quotaVal) : null,
                                  })
                                }
                                className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Usage Audit Logs */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead>
                  <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-2 text-start font-medium">Actor</th>
                    <th className="py-2 text-start font-medium">Route</th>
                    <th className="py-2 text-start font-medium">Provider / Model</th>
                    <th className="py-2 text-end font-medium">Status</th>
                    <th className="py-2 text-end font-medium">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {adminOverview.logs.slice(0, 15).map((log) => (
                    <tr key={log.id} className="h-9">
                      <td className="py-1.5 text-slate-500 dark:text-slate-400">{log.actor_key}</td>
                      <td className="py-1.5">{log.route}</td>
                      <td className="py-1.5 text-slate-500 dark:text-slate-400">
                        {log.provider} · {log.model}
                      </td>
                      <td className="py-1.5 text-end">{log.status}</td>
                      <td className="py-1.5 text-end">{log.latency_ms}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Admin Complete Source Code Browser */}
      {sourceFiles && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Complete Project Source Code ({sourceFiles.length} Source Files)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Inspect or copy any file directly inside Preview without secrets or database data.
              </p>
            </div>
            {(() => {
              const activeFile = sourceFiles.find((f) => f.path === selectedSourcePath) || sourceFiles[0];
              if (!activeFile) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(activeFile.content);
                    setCopiedSource(true);
                    setTimeout(() => setCopiedSource(false), 1500);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedSource ? t.common.copied : `Copy ${activeFile.path}`}</span>
                </button>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 min-w-0 max-h-[460px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {sourceFiles.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedSourcePath(f.path)}
                  className={`w-full px-3 py-2 text-start text-xs flex items-center justify-between gap-2 transition-colors ${
                    f.path === selectedSourcePath
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span className="font-mono truncate">{f.path}</span>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                    {f.bytes}B
                  </span>
                </button>
              ))}
            </div>

            <div className="lg:col-span-8 min-w-0 max-h-[460px] overflow-auto rounded-lg bg-slate-950 text-slate-100 p-4 border border-slate-800">
              <pre dir="ltr" className="text-xs font-mono whitespace-pre leading-relaxed">
                {(sourceFiles.find((f) => f.path === selectedSourcePath) || sourceFiles[0])?.content || ''}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
