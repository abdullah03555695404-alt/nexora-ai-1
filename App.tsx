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
  NoteEntry,
  PlatformStatus,
  ProviderId,
  ProviderSelectId,
  SectionId,
  Theme,
  UserProfile,
  VaultItem,
  WebsiteCloudProject,
  WorkspaceItem,
} from './types/nexora';
import { apiFetch } from './utils/api';
import { BUILDER_TEMPLATES } from './utils/builderRuntime';

const STORAGE_THREADS_KEY = 'nexora_threads_v1';
const STORAGE_PREFS_KEY = 'nexora_prefs_v1';
const STORAGE_BUILDER_KEY = 'nexora_builder_state_v1';
const STORAGE_NOTES_KEY = 'nexora_notes_v1';
const STORAGE_VAULT_KEY = 'nexora_vault_v1';

function createDefaultThread(): ChatThread {
  return {
    id: crypto.randomUUID(),
    title: 'New Chat',
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    messages: [],
    updatedAt: Date.now(),
  };
}

function createInitialBuilderState(): BuilderState {
  const starter = BUILDER_TEMPLATES.find((x) => x.framework === 'html-js') || BUILDER_TEMPLATES[0];
  return {
    projectName: starter.name,
    framework: starter.framework,
    entryFile: starter.entryFile,
    files: starter.files.map((f) => ({ ...f })),
    summary: starter.description,
  };
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}') as { lang?: Lang };
      return saved.lang === 'ur' || saved.lang === 'ar' ? saved.lang : 'en';
    } catch {
      return 'en';
    }
  });

  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}') as { theme?: Theme };
      return saved.theme === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [selectedProvider, setSelectedProvider] = useState<ProviderSelectId>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}') as {
        preferredProvider?: string;
      };
      const valid = new Set(['auto', 'gemini', 'groq', 'openrouter', 'openai', 'anthropic', 'ollama']);
      return saved.preferredProvider && valid.has(saved.preferredProvider)
        ? (saved.preferredProvider as ProviderSelectId)
        : 'auto';
    } catch {
      return 'auto';
    }
  });

  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || '{}') as {
        preferredModel?: string;
      };
      return typeof saved.preferredModel === 'string' && saved.preferredModel.trim()
        ? saved.preferredModel.trim().slice(0, 100)
        : 'auto';
    } catch {
      return 'auto';
    }
  });

  const [mode, setMode] = useState<AppMode>('chat');
  const [toolsSection, setToolsSection] = useState<
    Extract<SectionId, 'research' | 'coding' | 'documents' | 'writing' | 'education' | 'business'>
  >('research');
  const [promptInput, setPromptInput] = useState('');
  const [attachment, setAttachment] = useState<AttachmentPayload | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authName, setAuthName] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);

  // Chat Workspace state
  const [threads, setThreads] = useState<ChatThread[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_THREADS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      const valid = Array.isArray(parsed)
        ? parsed.filter(
            (th): th is ChatThread =>
              Boolean(th) && typeof th.id === 'string' && Array.isArray(th.messages)
          )
        : [];
      return valid.length > 0 ? valid : [createDefaultThread()];
    } catch {
      return [createDefaultThread()];
    }
  });
  const [activeThreadId, setActiveThreadId] = useState<string>(() => threads[0]?.id || '');
  const [chatError, setChatError] = useState('');

  // App & Website Builder state (strictly isolated inside Builder mode + sandboxed iframe)
  const [builderState, setBuilderState] = useState<BuilderState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_BUILDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BuilderState;
        if (parsed && Array.isArray(parsed.files) && parsed.files.length > 0) return parsed;
      }
    } catch {
      // Ignore
    }
    return createInitialBuilderState();
  });
  const [builderError, setBuilderError] = useState('');

  // Image Studio & Video Studio state
  const [imageState, setImageState] = useState<ImageStudioState>({
    prompt: '',
    enhancedPrompt: '',
    aspectRatio: '1:1',
    style: 'Photorealistic',
    sourceDataUrl: null,
    generatedDataUrl: null,
    requiresPaidKey: false,
    noticeMsg: '',
  });
  const [imageError, setImageError] = useState('');

  const [videoState, setVideoState] = useState<VideoStudioState>({
    prompt: '',
    enhancedPrompt: '',
    aspectRatio: '16:9',
    duration: '4s',
    motionStyle: 'ken-burns',
    referenceDataUrl: null,
    status: 'idle',
    videoUrl: null,
    jobId: null,
    provider: null,
    noticeMsg: '',
  });
  const [videoError, setVideoError] = useState('');

  // Utilities state (Notes, Scientific Calculator, Local File / Export Vault)
  const [utilityTab, setUtilityTab] = useState<UtilityTab>('notes');
  const [notes, setNotes] = useState<NoteEntry[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_NOTES_KEY);
      const parsed = raw ? (JSON.parse(raw) as NoteEntry[]) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [vaultItems, setVaultItems] = useState<VaultItem[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_VAULT_KEY);
      const parsed = raw ? (JSON.parse(raw) as VaultItem[]) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [calcExpression, setCalcExpression] = useState('');
  const [calcHistory, setCalcHistory] = useState<Array<{ expr: string; result: string }>>([]);
  const [angleMode, setAngleMode] = useState<'DEG' | 'RAD'>('DEG');

  const [platformStatus, setPlatformStatus] = useState<PlatformStatus | null>(null);
  const [cloudBuilderProjects, setCloudBuilderProjects] = useState<BuilderCloudProject[]>([]);
  const [cloudWebsiteProjects, setCloudWebsiteProjects] = useState<WebsiteCloudProject[]>([]);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const videoPollRef = useRef<number | null>(null);
  const itemSyncTimersRef = useRef<Map<string, number>>(new Map());
  const userRef = useRef<UserProfile | null>(null);
  const authTokenRef = useRef<string | null>(null);
  const threadsRef = useRef<ChatThread[]>(threads);
  const notesRef = useRef<NoteEntry[]>(notes);
  const vaultItemsRef = useRef<VaultItem[]>(vaultItems);

  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const t = TRANSLATIONS[lang];
  const isRtl = lang === 'ur' || lang === 'ar';

  userRef.current = user;
  authTokenRef.current = authToken;
  threadsRef.current = threads;
  notesRef.current = notes;
  vaultItemsRef.current = vaultItems;

  const activeThread = threads.find((th) => th.id === activeThreadId) || threads[0] || null;
  const filteredDrawerThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (th) =>
        th.title.toLowerCase().includes(q) ||
        th.messages.some((m) => m.text.toLowerCase().includes(q))
    );
  }, [threads, threadSearch]);

  const workspaceItemsForAdmin: WorkspaceItem[] = useMemo(() => {
    const noteItems: WorkspaceItem[] = notes.map((n) => ({
      id: n.id,
      kind: 'note',
      title: n.title,
      content: n.content,
      meta: { source: 'Notes Manager' },
      updatedAt: n.updatedAt,
    }));
    const fileItems: WorkspaceItem[] = vaultItems.map((v) => ({
      id: v.id,
      kind: 'file',
      title: v.title,
      content: v.content,
      meta: { source: v.source },
      updatedAt: v.createdAt,
    }));
    return [...noteItems, ...fileItems].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [notes, vaultItems]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem(
        STORAGE_PREFS_KEY,
        JSON.stringify({
          lang,
          theme,
          preferredProvider: selectedProvider,
          preferredModel: selectedModel,
        })
      );
    } catch {
      // Ignore
    }
  }, [lang, theme, isRtl, selectedProvider, selectedModel]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_THREADS_KEY, JSON.stringify(threads.slice(0, 40)));
    } catch {
      // Ignore
    }
  }, [threads]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_BUILDER_KEY, JSON.stringify(builderState));
    } catch {
      // Ignore
    }
  }, [builderState]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notes.slice(0, 100)));
    } catch {
      // Ignore
    }
  }, [notes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_VAULT_KEY, JSON.stringify(vaultItems.slice(0, 60)));
    } catch {
      // Ignore
    }
  }, [vaultItems]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (videoPollRef.current) window.clearTimeout(videoPollRef.current);
      for (const timer of itemSyncTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      itemSyncTimersRef.current.clear();
    };
  }, []);

  const refreshPlatformStatus = useCallback(async (tokenOverride?: string | null) => {
    try {
      const resp = await apiFetch('/api/platform/status', {}, tokenOverride ?? authTokenRef.current);
      if (resp.ok) {
        const data = (await resp.json()) as PlatformStatus;
        setPlatformStatus(data);
      }
    } catch {
      // Ignore network errors
    }
  }, []);

  const syncDownFromCloud = useCallback(async (tokenOverride?: string | null) => {
    const tok = tokenOverride ?? authTokenRef.current;
    try {
      const [threadsResp, itemsResp, builderResp, websiteResp, settingsResp] = await Promise.all([
        apiFetch('/api/workspace/threads', {}, tok),
        apiFetch('/api/workspace/items', {}, tok),
        apiFetch('/api/builder/projects', {}, tok),
        apiFetch('/api/website/projects', {}, tok),
        apiFetch('/api/workspace/settings', {}, tok),
      ]);

      if (settingsResp.ok) {
        const sd = (await settingsResp.json()) as {
          settings?: { lang?: Lang; theme?: Theme; preferredProvider?: string; preferredModel?: string };
        };
        if (sd.settings?.lang === 'en' || sd.settings?.lang === 'ur' || sd.settings?.lang === 'ar') {
          setLang(sd.settings.lang);
        }
        if (sd.settings?.theme === 'light' || sd.settings?.theme === 'dark') {
          setTheme(sd.settings.theme);
        }
        const validProv = new Set(['auto', 'gemini', 'groq', 'openrouter', 'openai', 'anthropic', 'ollama']);
        if (sd.settings?.preferredProvider && validProv.has(sd.settings.preferredProvider)) {
          setSelectedProvider(sd.settings.preferredProvider as ProviderSelectId);
        }
        if (typeof sd.settings?.preferredModel === 'string' && sd.settings.preferredModel.trim()) {
          setSelectedModel(sd.settings.preferredModel.trim().slice(0, 100));
        }
      }

      if (threadsResp.ok) {
        const d = (await threadsResp.json()) as { threads?: ChatThread[] };
        if (d.threads && d.threads.length > 0) {
          setThreads((prev) => {
            const byId = new Map<string, ChatThread>();
            for (const local of prev) {
              if (local.messages.length > 0) byId.set(local.id, local);
            }
            for (const cloud of d.threads || []) {
              const existing = byId.get(cloud.id);
              if (!existing || cloud.updatedAt >= existing.updatedAt) {
                byId.set(cloud.id, cloud);
              }
            }
            const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
            return merged.length > 0 ? merged : prev;
          });
        }
      }

      if (itemsResp.ok) {
        const d = (await itemsResp.json()) as { items?: WorkspaceItem[] };
        const cloudItems = d.items || [];
        const cloudNotes = cloudItems
          .filter((it) => it.kind === 'note')
          .map((it): NoteEntry => ({
            id: it.id,
            title: it.title,
            content: it.content,
            pinned: Boolean((it.meta as { pinned?: boolean })?.pinned),
            updatedAt: it.updatedAt,
          }));
        const cloudVault = cloudItems
          .filter((it) => it.kind === 'file')
          .map((it): VaultItem => {
            const meta = it.meta as {
              filename?: string;
              mimeType?: string;
              vaultKind?: VaultItem['kind'];
              source?: string;
            };
            return {
              id: it.id,
              title: it.title,
              kind: meta?.vaultKind || 'text',
              filename: meta?.filename || `${it.title.slice(0, 32).replace(/\s+/g, '_')}.txt`,
              mimeType: meta?.mimeType || 'text/plain',
              content: it.content,
              source: meta?.source || 'Cloud Sync',
              createdAt: it.updatedAt,
            };
          });

        if (cloudNotes.length > 0) {
          setNotes((prev) => {
            const map = new Map(prev.map((n) => [n.id, n]));
            for (const cn of cloudNotes) {
              const ex = map.get(cn.id);
              if (!ex || cn.updatedAt >= ex.updatedAt) map.set(cn.id, cn);
            }
            return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
          });
        }

        if (cloudVault.length > 0) {
          setVaultItems((prev) => {
            const map = new Map(prev.map((v) => [v.id, v]));
            for (const cv of cloudVault) {
              const ex = map.get(cv.id);
              if (!ex || cv.createdAt >= ex.createdAt) map.set(cv.id, cv);
            }
            return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
          });
        }
      }

      if (builderResp.ok) {
        const d = (await builderResp.json()) as { projects?: BuilderCloudProject[] };
        setCloudBuilderProjects(d.projects || []);
      }

      if (websiteResp.ok) {
        const d = (await websiteResp.json()) as { projects?: WebsiteCloudProject[] };
        setCloudWebsiteProjects(d.projects || []);
      }
    } catch {
      // Ignore sync errors
    }
  }, []);

  const syncLocalGuestDataToCloud = useCallback(async (tokenOverride?: string | null) => {
    const tok = tokenOverride ?? authTokenRef.current;
    try {
      const localThreads = threadsRef.current.filter((th) => th.messages.length > 0);
      for (const th of localThreads.slice(0, 20)) {
        await apiFetch(
          '/api/workspace/threads',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(th),
          },
          tok
        ).catch(() => {});
      }

      for (const n of notesRef.current.slice(0, 40)) {
        await apiFetch(
          '/api/workspace/items',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: n.id,
              kind: 'note',
              title: n.title || 'Untitled Note',
              content: (n.content || '').slice(0, 1_900_000),
              meta: { source: 'Notes Manager', ...(n.pinned ? { pinned: true } : {}) },
              updatedAt: n.updatedAt,
            }),
          },
          tok
        ).catch(() => {});
      }

      for (const v of vaultItemsRef.current.slice(0, 30)) {
        if ((v.content || '').length > 1_950_000) continue;
        await apiFetch(
          '/api/workspace/items',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: v.id,
              kind: 'file',
              title: v.title,
              content: v.content,
              meta: {
                source: v.source,
                filename: v.filename,
                mimeType: v.mimeType,
                vaultKind: v.kind,
              },
              updatedAt: v.createdAt,
            }),
          },
          tok
        ).catch(() => {});
      }
    } catch {
      // Ignore non-fatal guest migration errors
    }
  }, []);

  // Restore session from HttpOnly cookie across page reloads
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const resp = await apiFetch('/api/auth/me');
        if (resp.ok && active) {
          const data = (await resp.json()) as { user?: UserProfile | null };
          if (data.user) {
            setUser(data.user);
            void syncDownFromCloud(null);
          }
        }
      } catch {
        // Ignore session check failure offline
      } finally {
        if (active) {
          void refreshPlatformStatus(null);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshPlatformStatus, syncDownFromCloud]);

  const syncThreadToCloud = useCallback(async (thread: ChatThread) => {
    if (!userRef.current && !authTokenRef.current) return;
    try {
      await apiFetch(
        '/api/workspace/threads',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(thread),
        },
        authTokenRef.current
      );
    } catch {
      // Ignore
    }
  }, []);

  // Debounced sync of user preferences to /api/workspace/settings when authenticated
  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      void apiFetch(
        '/api/workspace/settings',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lang,
            theme,
            preferredProvider: selectedProvider,
            preferredModel: selectedModel,
          }),
        },
        authTokenRef.current
      ).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [lang, theme, selectedProvider, selectedModel, user]);

  const syncWorkspaceItem = useCallback((payload: WorkspaceItem, immediate = false) => {
    if (!userRef.current && !authTokenRef.current) return;
    const prevTimer = itemSyncTimersRef.current.get(payload.id);
    if (prevTimer) window.clearTimeout(prevTimer);

    const runSync = async () => {
      itemSyncTimersRef.current.delete(payload.id);
      try {
        await apiFetch(
          '/api/workspace/items',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...payload,
              content: payload.content.slice(0, 2_000_000),
            }),
          },
          authTokenRef.current
        );
      } catch {
        // Ignore
      }
    };

    if (immediate) {
      void runSync();
    } else {
      const timer = window.setTimeout(() => void runSync(), 650);
      itemSyncTimersRef.current.set(payload.id, timer);
    }
  }, []);

  const deleteWorkspaceItemFromCloud = useCallback(async (id: string) => {
    const prevTimer = itemSyncTimersRef.current.get(id);
    if (prevTimer) {
      window.clearTimeout(prevTimer);
      itemSyncTimersRef.current.delete(id);
    }
    if (!userRef.current && !authTokenRef.current) return;
    try {
      await apiFetch(`/api/workspace/items/${encodeURIComponent(id)}`, { method: 'DELETE' }, authTokenRef.current);
    } catch {
      // Ignore
    }
  }, []);

  const handleNotesChange = useCallback(
    (next: NoteEntry[]) => {
      const prevMap = new Map(notes.map((n) => [n.id, n]));
      const nextIds = new Set(next.map((n) => n.id));
      for (const oldNote of notes) {
        if (!nextIds.has(oldNote.id)) {
          void deleteWorkspaceItemFromCloud(oldNote.id);
        }
      }
      for (const n of next) {
        const prev = prevMap.get(n.id);
        if (!prev || prev.updatedAt !== n.updatedAt || prev.title !== n.title || prev.content !== n.content || prev.pinned !== n.pinned) {
          syncWorkspaceItem(
            {
              id: n.id,
              kind: 'note',
              title: n.title || 'Untitled Note',
              content: n.content,
              meta: { source: 'Notes Manager', ...(n.pinned ? { pinned: true } : {}) } as WorkspaceItem['meta'],
              updatedAt: n.updatedAt,
            },
            !prev
          );
        }
      }
      setNotes(next);
    },
    [deleteWorkspaceItemFromCloud, notes, syncWorkspaceItem]
  );

  const handleVaultChange = useCallback(
    (next: VaultItem[]) => {
      const prevMap = new Map(vaultItems.map((v) => [v.id, v]));
      const nextIds = new Set(next.map((v) => v.id));
      for (const oldItem of vaultItems) {
        if (!nextIds.has(oldItem.id)) {
          void deleteWorkspaceItemFromCloud(oldItem.id);
        }
      }
      for (const v of next) {
        const prev = prevMap.get(v.id);
        if (
          !prev ||
          prev.createdAt !== v.createdAt ||
          prev.title !== v.title ||
          prev.content !== v.content
        ) {
          syncWorkspaceItem(
            {
              id: v.id,
              kind: 'file',
              title: v.title,
              content: v.content,
              meta: {
                source: v.source,
                language: v.filename,
                filename: v.filename,
                mimeType: v.mimeType,
                vaultKind: v.kind,
              } as WorkspaceItem['meta'],
              updatedAt: v.createdAt,
            },
            !prev
          );
        }
      }
      setVaultItems(next);
    },
    [deleteWorkspaceItemFromCloud, syncWorkspaceItem, vaultItems]
  );

  const handleCreateThread = () => {
    const newThread = createDefaultThread();
    setThreads((prev) => [newThread, ...prev]);
    setActiveThreadId(newThread.id);
    setMode('chat');
    setMenuOpen(false);
    return newThread;
  };

  const handleUpdateThread = (updated: ChatThread) => {
    setThreads((prev) => {
      const exists = prev.some((x) => x.id === updated.id);
      const next = exists
        ? prev.map((x) => (x.id === updated.id ? updated : x))
        : [updated, ...prev];
      return next.sort((a, b) => b.updatedAt - a.updatedAt);
    });
    void syncThreadToCloud(updated);
  };

  const handleRenameThread = (id: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed) {
      setEditingThreadId(null);
      return;
    }
    setThreads((prev) =>
      prev.map((th) => {
        if (th.id !== id) return th;
        const updated = { ...th, title: trimmed.slice(0, 80), updatedAt: Date.now() };
        void syncThreadToCloud(updated);
        return updated;
      })
    );
    setEditingThreadId(null);
  };

  const handleDeleteThread = (id: string) => {
    setThreads((prev) => {
      const remaining = prev.filter((x) => x.id !== id);
      const safe = remaining.length > 0 ? remaining : [createDefaultThread()];
      if (activeThreadId === id) setActiveThreadId(safe[0].id);
      return safe;
    });
    if (userRef.current || authTokenRef.current) {
      void apiFetch(`/api/workspace/threads/${encodeURIComponent(id)}`, { method: 'DELETE' }, authTokenRef.current);
    }
  };

  const handleSaveToVault = (item: Omit<VaultItem, 'id' | 'createdAt'>) => {
    const entry: VaultItem = { ...item, id: crypto.randomUUID(), createdAt: Date.now() };
    handleVaultChange([entry, ...vaultItems]);
  };

  const handleSaveCloudProject = async (): Promise<boolean> => {
    if (!user) {
      setAuthModalOpen(true);
      return false;
    }
    setBuilderError('');
    const projectId = builderState.id || crypto.randomUUID();
    const isWebsite = builderState.projectTarget === 'website';
    try {
      const resp = await apiFetch(
        isWebsite ? '/api/website/projects' : '/api/builder/projects',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isWebsite
              ? {
                  id: projectId,
                  name: builderState.projectName || 'NEXORA Website',
                  category: builderState.websiteCategory || 'landing',
                  stack: builderState.framework === 'react-ts' ? 'react-ts' : 'html-css-js',
                  siteLang: lang,
                  designStyle: 'modern-clean',
                  description: builderState.summary || '',
                  files: builderState.files,
                  entryFile: builderState.entryFile,
                  updatedAt: Date.now(),
                }
              : {
                  id: projectId,
                  name: builderState.projectName || 'NEXORA App',
                  framework: builderState.framework,
                  description: builderState.summary || '',
                  files: builderState.files,
                  entryFile: builderState.entryFile,
                  updatedAt: Date.now(),
                }
          ),
        },
        authToken
      );
      if (!resp.ok) {
        const d = (await resp.json().catch(() => ({ error: 'Save failed' }))) as { error?: string };
        throw new Error(d.error || `HTTP ${resp.status}`);
      }
      setBuilderState((prev) => ({ ...prev, id: projectId }));
      await syncDownFromCloud(authToken);
      return true;
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : 'Unable to save cloud project.');
      return false;
    }
  };

  const handleDeleteCloudProject = async (target: BuilderTargetMode, id: string) => {
    if (!user) return;
    try {
      const endpoint =
        target === 'website'
          ? `/api/website/projects/${encodeURIComponent(id)}`
          : `/api/builder/projects/${encodeURIComponent(id)}`;
      const resp = await apiFetch(endpoint, { method: 'DELETE' }, authToken);
      if (resp.ok) {
        if (builderState.id === id) {
          setBuilderState((prev) => ({ ...prev, id: undefined }));
        }
        await syncDownFromCloud(authToken);
      }
    } catch {
      // Ignore
    }
  };

  const handleEvaluateCalc = (expr: string, modeAngle: 'DEG' | 'RAD') => {
    const trimmed = expr.trim();
    if (!trimmed) return;
    try {
      const result = evaluateMathExpression(trimmed, modeAngle);
      setCalcExpression(result);
      setCalcHistory((prev) => [{ expr: trimmed, result }, ...prev.slice(0, 19)]);
    } catch (err) {
      const msg = err instanceof Error ? `Error: ${err.message}` : 'Error';
      setCalcHistory((prev) => [{ expr: trimmed, result: msg }, ...prev.slice(0, 19)]);
    }
  };

  const handleAttachmentChange = (att: AttachmentPayload | null) => {
    setAttachment(att);
    if (att && att.dataUrl) {
      if (mode === 'image') {
        setImageState((prev) => ({
          ...prev,
          sourceDataUrl: att.dataUrl,
          generatedDataUrl: null,
        }));
      } else if (mode === 'video') {
        setVideoState((prev) => ({ ...prev, referenceDataUrl: att.dataUrl }));
      }
    }
  };

  const streamChatTurn = async (baseThread: ChatThread, messagesToSend: ChatMessage[]) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setChatError(t.common.offline);
      return;
    }
    const assistantId = crypto.randomUUID();
    const initialProvider: ProviderId =
      selectedProvider === 'auto' ? 'gemini' : selectedProvider;
    let currentThread: ChatThread = {
      ...baseThread,
      messages: [
        ...messagesToSend,
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          statusLabel:
            lang === 'ur'
              ? 'سوچ رہا ہے...'
              : lang === 'ar'
                ? 'جاري التفكير...'
                : 'Thinking...',
          provider: initialProvider,
          requestedProvider: selectedProvider,
          model: selectedModel === 'auto' ? 'auto' : selectedModel,
          createdAt: Date.now(),
        },
      ],
      updatedAt: Date.now(),
    };

    handleUpdateThread(currentThread);
    setIsGenerating(true);
    setChatError('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const payloadMessages = messagesToSend.map((m) => ({
        role: m.role,
        text: m.text,
        imageBase64: m.imageBase64,
        imageMimeType: m.imageMimeType,
      }));

      const resp = await apiFetch(
        '/api/chat/stream',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            messages: payloadMessages,
            provider: selectedProvider,
            model: selectedModel !== 'auto' ? selectedModel : undefined,
            lang,
          }),
        },
        authToken
      );

      if (!resp.ok || !resp.body) {
        const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
        throw new Error(errBody.error || `Request failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const evt of events) {
          const line = evt.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          const payload = JSON.parse(line.slice(6)) as {
            type: 'chunk' | 'done' | 'error';
            text?: string;
            error?: string;
            provider?: ProviderId;
            model?: string;
            failoverUsed?: boolean;
            failoverFrom?: ProviderId;
            failoverReason?: string;
            latencyMs?: number;
          };

          if (payload.type === 'chunk' && payload.text) {
            accumulated += payload.text;
            currentThread = {
              ...currentThread,
              messages: currentThread.messages.map((m) =>
                m.id === assistantId ? { ...m, text: accumulated, statusLabel: undefined } : m
              ),
              updatedAt: Date.now(),
            };
            handleUpdateThread(currentThread);
          } else if (payload.type === 'done') {
            currentThread = {
              ...currentThread,
              provider: payload.provider || currentThread.provider,
              model: payload.model || currentThread.model,
              messages: currentThread.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      text: accumulated,
                      statusLabel: undefined,
                      provider: payload.provider || m.provider,
                      model: payload.model || m.model,
                      failoverUsed: Boolean(payload.failoverUsed),
                      failoverFrom: payload.failoverFrom,
                      failoverReason: payload.failoverReason,
                      latencyMs: payload.latencyMs,
                    }
                  : m
              ),
              updatedAt: Date.now(),
            };
            handleUpdateThread(currentThread);
          } else if (payload.type === 'error') {
            throw new Error(payload.error || 'Chat generation failed.');
          }
        }
      }
      void refreshPlatformStatus();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Unable to generate response.';
        setChatError(msg);
        currentThread = {
          ...currentThread,
          messages: currentThread.messages.map((m) =>
            m.id === assistantId && !m.text
              ? { ...m, text: msg, statusLabel: undefined }
              : m
          ),
        };
        handleUpdateThread(currentThread);
      }
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  };

  const runBuilderRequest = async (params: {
    prompt: string;
    att: AttachmentPayload | null;
    fixErrorLog?: string;
  }) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setBuilderError(t.common.offline);
      return;
    }
    setIsGenerating(true);
    setBuilderError('');
    const controller = new AbortController();
    abortRef.current = controller;

    const fullPrompt = params.att?.textContent
      ? `${params.prompt}\n\nAttached Reference File (${params.att.name}):\n${params.att.textContent.slice(0, 12000)}`
      : params.prompt;

    const isWebsite = builderState.projectTarget === 'website' && !params.fixErrorLog;
    const lockedSet = new Set(builderState.lockedPaths || []);

    try {
      const resp = await apiFetch(
        isWebsite ? '/api/website/ai' : '/api/builder/ai',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify(
            isWebsite
              ? {
                  mode: builderState.files.length > 0 ? 'modify-site' : 'generate-site',
                  prompt: fullPrompt,
                  category: builderState.websiteCategory || 'landing',
                  stack: builderState.framework === 'react-ts' ? 'react-ts' : 'html-css-js',
                  siteLang: lang,
                  uiLang: lang,
                  files: builderState.files,
                  lockedPaths: builderState.lockedPaths || [],
                  provider: selectedProvider,
                }
              : {
                  mode: params.fixErrorLog ? 'fix-error' : 'generate',
                  prompt: fullPrompt || 'Fix all compile and runtime errors cleanly.',
                  framework: builderState.framework,
                  activeFilePath: builderState.entryFile,
                  errorLog: params.fixErrorLog || '',
                  files: builderState.files,
                  lang,
                  provider: selectedProvider,
                }
          ),
        },
        authToken
      );

      const data = (await resp.json()) as {
        summary?: string;
        explanation?: string;
        filesToUpsert?: Array<{ path: string; content: string }>;
        filesToDelete?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `Builder failed (${resp.status})`);

      const nextMap = new Map(builderState.files.map((f) => [f.path, f.content]));
      for (const del of data.filesToDelete || []) {
        if (!lockedSet.has(del)) {
          nextMap.delete(del);
        }
      }
      for (const up of data.filesToUpsert || []) {
        if (!lockedSet.has(up.path)) {
          nextMap.set(up.path, up.content);
        }
      }
      const nextFiles = Array.from(nextMap.entries()).map(([p, content]) => ({
        path: p,
        content,
      }));
      if (nextFiles.length === 0) {
        throw new Error('Builder did not return any project files.');
      }
      const nextEntry = nextFiles.some((f) => f.path === 'index.html')
        ? 'index.html'
        : nextFiles[0].path;

      setBuilderState((prev) => ({
        ...prev,
        projectName:
          params.fixErrorLog || !params.prompt
            ? prev.projectName
            : params.prompt.slice(0, 40) || prev.projectName,
        entryFile: nextEntry,
        files: nextFiles,
        summary: data.summary || data.explanation || prev.summary,
      }));
      void refreshPlatformStatus();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setBuilderError(err instanceof Error ? err.message : 'Unable to build project.');
      }
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  };

  const runBuilderFromPrompt = (prompt: string, att: AttachmentPayload | null) =>
    runBuilderRequest({ prompt, att });

  const handleFixBuilderErrors = (errorLog: string) => {
    void runBuilderRequest({
      prompt: 'Analyze and fix all compile and runtime errors in this project.',
      att: null,
      fixErrorLog: errorLog,
    });
  };

  const runImageStudioFromPrompt = async (prompt: string, att: AttachmentPayload | null) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setImageError(t.common.offline);
      return;
    }
    setIsGenerating(true);
    setImageError('');
    const controller = new AbortController();
    abortRef.current = controller;

    const styledPrompt = `${prompt} (Style: ${imageState.style}, Aspect Ratio: ${imageState.aspectRatio})`;
    const activeSource = att?.dataUrl || imageState.sourceDataUrl;

    try {
      const capsResp = await apiFetch('/api/studio/capabilities', { signal: controller.signal }, authToken).catch(() => null);
      const caps = capsResp?.ok
        ? ((await capsResp.json()) as {
            ai?: { imageGeneration?: Record<string, { ready?: boolean }> };
          })
        : null;
      const imgCaps = caps?.ai?.imageGeneration || {};
      const readyProvider = imgCaps.custom?.ready
        ? 'custom'
        : imgCaps.openai?.ready
          ? 'openai'
          : imgCaps.gemini?.ready
            ? 'gemini'
            : null;

      if (!readyProvider) {
        const enhResp = await apiFetch(
          '/api/studio/prompt-enhance',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({ prompt: styledPrompt, medium: 'image', lang }),
          },
          authToken
        );
        const enh = (await enhResp.json()) as { enhancedPrompt?: string; error?: string };
        if (!enhResp.ok) throw new Error(enh.error || `Prompt enhancer HTTP ${enhResp.status}`);
        const posterUrl = renderLocalPosterDataUrl({
          text: enh.enhancedPrompt || styledPrompt,
          aspectRatio: imageState.aspectRatio,
          style: imageState.style,
        });
        setImageState((prev) => ({
          ...prev,
          prompt,
          enhancedPrompt: enh.enhancedPrompt || styledPrompt,
          sourceDataUrl: activeSource || posterUrl,
          requiresPaidKey: true,
          noticeMsg:
            lang === 'ur'
              ? 'کلاؤڈ پکسل رینڈرنگ کے لیے بلڈ میڈیا API کلید (ENABLE_PAID_GEMINI_MEDIA=true یا OpenAI/Custom کلید) درکار ہے۔ لوکل کینوس ایڈیٹر اور فلٹرز مفت کام کرتے ہیں۔'
              : lang === 'ar'
                ? 'يتطلب إنشاء الصور السحابي مفتاح وسائط مدفوعًا (ENABLE_PAID_GEMINI_MEDIA=true أو OpenAI/Custom). محرر اللوحة المحلي والمرشحات تعمل مجانًا.'
                : 'Cloud pixel rendering requires a billed media key (ENABLE_PAID_GEMINI_MEDIA=true, OpenAI, or Custom Image API). Local Canvas editing & filters remain free.',
        }));
        return;
      }

      const endpoint =
        activeSource && prompt && readyProvider === 'gemini'
          ? '/api/studio/image/edit'
          : '/api/studio/image/generate';
      const bodyPayload =
        endpoint === '/api/studio/image/edit'
          ? {
              imageBase64: activeSource,
              mimeType: att?.mimeType || 'image/png',
              instruction: styledPrompt,
              aspectRatio: imageState.aspectRatio,
            }
          : {
              prompt: styledPrompt,
              provider: readyProvider,
              aspectRatio: imageState.aspectRatio,
            };

      const resp = await apiFetch(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify(bodyPayload),
        },
        authToken
      );
      const data = (await resp.json()) as {
        imageDataUrl?: string;
        error?: string;
      };

      if (resp.ok && data.imageDataUrl) {
        setImageState((prev) => ({
          ...prev,
          prompt,
          enhancedPrompt: styledPrompt,
          sourceDataUrl: activeSource,
          generatedDataUrl: data.imageDataUrl!,
          requiresPaidKey: false,
          noticeMsg: '',
        }));
        return;
      }

      throw new Error(data.error || `Image Studio HTTP ${resp.status}`);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setImageError(err instanceof Error ? err.message : 'Image generation error.');
      }
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  };

  const pollVideoJob = useCallback(
    async (provider: string, jobId: string) => {
      try {
        const resp = await apiFetch(
          `/api/studio/video/status/${encodeURIComponent(provider)}/${encodeURIComponent(jobId)}`,
          {},
          authToken
        );
        const data = (await resp.json()) as {
          status?: 'processing' | 'completed' | 'failed';
          videoUrl?: string;
          error?: string;
        };
        if (data.status === 'completed' && data.videoUrl) {
          setVideoState((prev) => ({
            ...prev,
            status: 'completed',
            videoUrl: data.videoUrl!,
            noticeMsg: '',
          }));
          setIsGenerating(false);
          return;
        }
        if (data.status === 'failed') {
          setVideoState((prev) => ({
            ...prev,
            status: 'failed',
            noticeMsg: data.error || 'Cloud video job failed.',
          }));
          setIsGenerating(false);
          return;
        }
        videoPollRef.current = window.setTimeout(() => {
          void pollVideoJob(provider, jobId);
        }, 4000);
      } catch (err) {
        setVideoState((prev) => ({
          ...prev,
          status: 'failed',
          noticeMsg: err instanceof Error ? err.message : 'Polling failed.',
        }));
        setIsGenerating(false);
      }
    },
    [authToken]
  );

  const runVideoStudioFromPrompt = async (prompt: string, att: AttachmentPayload | null) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setVideoError(t.common.offline);
      return;
    }
    setIsGenerating(true);
    setVideoError('');
    const controller = new AbortController();
    abortRef.current = controller;

    const refDataUrl = att?.dataUrl || videoState.referenceDataUrl;
    setVideoState((prev) => ({
      ...prev,
      prompt,
      referenceDataUrl: refDataUrl,
      status: 'preparing',
      noticeMsg: '',
    }));

    try {
      const capsResp = await apiFetch('/api/studio/capabilities', { signal: controller.signal }, authToken).catch(() => null);
      const caps = capsResp?.ok
        ? ((await capsResp.json()) as {
            ai?: { videoGeneration?: Record<string, { ready?: boolean }> };
          })
        : null;
      const vidCaps = caps?.ai?.videoGeneration || {};
      const readyProvider = vidCaps.custom?.ready
        ? 'custom'
        : vidCaps.runway?.ready
          ? 'runway'
          : vidCaps.replicate?.ready
            ? 'replicate'
            : vidCaps.gemini?.ready
              ? 'gemini'
              : null;

      if (!readyProvider) {
        const enhResp = await apiFetch(
          '/api/studio/prompt-enhance',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({ prompt, medium: 'video', lang }),
          },
          authToken
        );
        const enh = (await enhResp.json()) as { enhancedPrompt?: string; error?: string };
        if (!enhResp.ok) throw new Error(enh.error || `Prompt enhancer HTTP ${enhResp.status}`);
        setVideoState((prev) => ({
          ...prev,
          enhancedPrompt: enh.enhancedPrompt || prompt,
          status: 'requires_paid_key',
          noticeMsg:
            lang === 'ur'
              ? 'کلاؤڈ AI ویڈیو کے لیے بلڈ API کلید درکار ہے۔ براؤزر میں فوری ویڈیو بنانے کے لیے "لوکل موشن ویڈیو بنائیں" بٹن استعمال کریں۔'
              : lang === 'ar'
                ? 'يتطلب إنشاء الفيديو السحابي مفتاح API مدفوعًا. استخدم زر "إنشاء فيديو حركة محلي" أعلاه لإنشاء فيديو WebM في المتصفح.'
                : 'Cloud AI video generation requires a billed key. Use "Render Motion WebM" above to create a playable WebM video directly in your browser.',
        }));
        setIsGenerating(false);
        return;
      }

      const resp = await apiFetch(
        '/api/studio/video/generate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: `${prompt} (Motion: ${videoState.motionStyle})`,
            provider: readyProvider,
            aspectRatio: videoState.aspectRatio === '1:1' ? '16:9' : videoState.aspectRatio,
            duration: videoState.duration,
            imageBase64: refDataUrl || undefined,
            imageMimeType: att?.mimeType || 'image/png',
          }),
        },
        authToken
      );

      const data = (await resp.json()) as {
        jobId?: string;
        provider?: string;
        error?: string;
      };

      if (resp.ok && data.jobId && data.provider) {
        setVideoState((prev) => ({
          ...prev,
          jobId: data.jobId!,
          provider: data.provider!,
          status: 'processing',
        }));
        void pollVideoJob(data.provider, data.jobId);
        return;
      }

      throw new Error(data.error || `Video Studio HTTP ${resp.status}`);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Video Studio error.';
        setVideoError(msg);
        setVideoState((prev) => ({ ...prev, status: 'failed', noticeMsg: msg }));
      }
      setIsGenerating(false);
    } finally {
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (videoPollRef.current) {
      window.clearTimeout(videoPollRef.current);
      videoPollRef.current = null;
    }
    setIsGenerating(false);
  };

  const handlePromptSubmit = async () => {
    if (isGenerating) return;
    const rawText = promptInput.trim();
    if (!rawText && !attachment) return;

    const currentAttachment = attachment;
    setPromptInput('');
    setAttachment(null);

    if (mode === 'chat') {
      const target = activeThread || handleCreateThread();
      const combinedText = currentAttachment?.textContent
        ? `${rawText || `Analyze file: ${currentAttachment.name}`}\n\n\`\`\`\n${currentAttachment.textContent.slice(0, 12000)}\n\`\`\``
        : rawText ||
          (lang === 'ur'
            ? 'اس تصویر کا تجزیہ کریں۔'
            : lang === 'ar'
              ? 'يرجى تحليل هذه الصورة.'
              : 'Analyze this image.');
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        text: combinedText,
        imageBase64: currentAttachment?.base64 || undefined,
        imageMimeType: currentAttachment?.dataUrl ? currentAttachment.mimeType : undefined,
        createdAt: Date.now(),
      };
      const nextTitle =
        target.messages.length === 0
          ? (rawText || currentAttachment?.name || 'New Chat').slice(0, 48)
          : target.title;
      await streamChatTurn({ ...target, title: nextTitle }, [...target.messages, userMsg]);
      return;
    }

    if (mode === 'builder') {
      await runBuilderFromPrompt(
        rawText || `Build an interactive web app inspired by ${currentAttachment?.name}`,
        currentAttachment
      );
      return;
    }

    if (mode === 'image') {
      await runImageStudioFromPrompt(
        rawText || 'Enhance artistic detail and balanced lighting',
        currentAttachment
      );
      return;
    }

    if (mode === 'video') {
      await runVideoStudioFromPrompt(
        rawText || 'Smooth cinematic camera motion across the scene',
        currentAttachment
      );
      return;
    }

    if (mode === 'tools') {
      const target = activeThread || handleCreateThread();
      const prefix = `[${toolsSection.toUpperCase()}]: `;
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        text: `${prefix}${rawText}`,
        imageBase64: currentAttachment?.base64 || undefined,
        imageMimeType: currentAttachment?.dataUrl ? currentAttachment.mimeType : undefined,
        createdAt: Date.now(),
      };
      setMode('chat');
      await streamChatTurn({ ...target, title: rawText.slice(0, 48) }, [...target.messages, userMsg]);
      return;
    }

    // Utilities mode
    if (currentAttachment) {
      handleSaveToVault({
        title: rawText.slice(0, 48) || currentAttachment.name,
        kind: currentAttachment.dataUrl ? 'image' : 'text',
        filename: currentAttachment.name,
        mimeType: currentAttachment.mimeType,
        content: currentAttachment.dataUrl || currentAttachment.textContent || '',
        source: 'Utilities Attachment',
      });
      if (!rawText) {
        setUtilityTab('vault');
        return;
      }
    }

    const looksLikeMath =
      (/^([0-9+\-*/^().%\sπe]|sin|cos|tan|log|ln|sqrt|abs)+$/i.test(rawText) &&
        (/[0-9+\-*/^√]/.test(rawText) || /^(pi|e)$/i.test(rawText))) ||
      /^(sin|cos|tan|log|ln|sqrt|abs)\(/i.test(rawText);
    if (looksLikeMath) {
      setUtilityTab('calculator');
      setCalcExpression(rawText);
      handleEvaluateCalc(rawText, angleMode);
    } else if (rawText) {
      setUtilityTab('notes');
      const newNote: NoteEntry = {
        id: crypto.randomUUID(),
        title: rawText.split('\n')[0].slice(0, 48) || 'Quick Note',
        content: rawText,
        pinned: false,
        updatedAt: Date.now(),
      };
      handleNotesChange([newNote, ...notes]);
    }
  };

  const handleRegenerate = async () => {
    if (!activeThread || isGenerating || activeThread.messages.length === 0) return;
    let lastUserIdx = -1;
    for (let i = activeThread.messages.length - 1; i >= 0; i--) {
      if (activeThread.messages[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx < 0) return;
    await streamChatTurn(activeThread, activeThread.messages.slice(0, lastUserIdx + 1));
  };

  const handleSendMediaToChat = (payload: { text: string; dataUrl?: string }) => {
    const target = activeThread || handleCreateThread();
    const base64 = payload.dataUrl ? payload.dataUrl.replace(/^data:[^;]+;base64,/, '') : undefined;
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text: payload.text,
      imageBase64: base64,
      imageMimeType: base64 ? 'image/png' : undefined,
      createdAt: Date.now(),
    };
    const nextThread: ChatThread = {
      ...target,
      title: target.messages.length === 0 ? payload.text.slice(0, 48) : target.title,
      messages: [...target.messages, msg],
      updatedAt: Date.now(),
    };
    handleUpdateThread(nextThread);
    setMode('chat');
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        authMode === 'login'
          ? { email: authEmail, password: authPassword }
          : { email: authEmail, name: authName, password: authPassword };
      const resp = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await resp.json()) as { token?: string; user?: UserProfile; error?: string };
      if (!resp.ok || !data.user) {
        throw new Error(data.error || 'Authentication failed.');
      }
      const tok = data.token || null;
      setAuthToken(tok);
      setUser(data.user);
      setAuthPassword('');
      setAuthModalOpen(false);
      void (async () => {
        await syncLocalGuestDataToCloud(tok);
        await syncDownFromCloud(tok);
        await refreshPlatformStatus(tok);
      })();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = async (overrideEmail?: string, overrideName?: string) => {
    setAuthError('');
    setAuthBusy(true);
    try {
      const email = overrideEmail || authEmail || 'user@gmail.com';
      const name = overrideName || authName || email.split('@')[0] || 'Google User';
      const googleId = `google-${btoa(email).slice(0, 16)}`;

      const resp = await apiFetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name, googleId, picture: '' }),
      });
      const data = (await resp.json()) as { token?: string; user?: UserProfile; error?: string };
      if (!resp.ok || !data.user) {
        throw new Error(data.error || 'Google authentication failed. Please check configuration.');
      }
      const tok = data.token || null;
      setAuthToken(tok);
      setUser(data.user);
      setAuthModalOpen(false);
      void (async () => {
        await syncLocalGuestDataToCloud(tok);
        await syncDownFromCloud(tok);
        await refreshPlatformStatus(tok);
      })();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In error.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }, authToken).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setCloudBuilderProjects([]);
    setCloudWebsiteProjects([]);
    const fresh = createDefaultThread();
    setThreads([fresh]);
    setActiveThreadId(fresh.id);
    setNotes([]);
    setVaultItems([]);
    try {
      localStorage.removeItem(STORAGE_THREADS_KEY);
      localStorage.removeItem(STORAGE_NOTES_KEY);
      localStorage.removeItem(STORAGE_VAULT_KEY);
    } catch {
      // Ignore
    }
    void refreshPlatformStatus(null);
  };

  const handleImportBackup = useCallback(
    (data: {
      items?: WorkspaceItem[];
      threads?: ChatThread[];
      builderState?: BuilderState | null;
      builderProjects?: unknown[];
      websiteProjects?: unknown[];
    }) => {
      if (Array.isArray(data.threads) && data.threads.length > 0) {
        const validThreads = data.threads.filter(
          (th): th is ChatThread =>
            Boolean(th) && typeof th.id === 'string' && Array.isArray(th.messages)
        );
        if (validThreads.length > 0) {
          setThreads((prev) => {
            const byId = new Map(prev.map((x) => [x.id, x]));
            for (const th of validThreads) {
              const ex = byId.get(th.id);
              if (!ex || th.updatedAt >= ex.updatedAt) {
                byId.set(th.id, th);
                void syncThreadToCloud(th);
              }
            }
            return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
          });
        }
      }

      if (Array.isArray(data.items) && data.items.length > 0) {
        const nextNotes = [...notes];
        const nextVault = [...vaultItems];
        const noteMap = new Map(nextNotes.map((n) => [n.id, n]));
        const vaultMap = new Map(nextVault.map((v) => [v.id, v]));

        for (const it of data.items) {
          if (!it || typeof it.id !== 'string') continue;
          if (it.kind === 'note') {
            noteMap.set(it.id, {
              id: it.id,
              title: it.title || 'Imported Note',
              content: it.content || '',
              pinned: false,
              updatedAt: it.updatedAt || Date.now(),
            });
          } else {
            vaultMap.set(it.id, {
              id: it.id,
              title: it.title || 'Imported File',
              kind: 'text',
              filename: `${(it.title || 'file').slice(0, 32).replace(/\s+/g, '_')}.txt`,
              mimeType: 'text/plain',
              content: it.content || '',
              source: it.meta?.source || 'Backup Import',
              createdAt: it.updatedAt || Date.now(),
            });
          }
          syncWorkspaceItem(it, true);
        }
        setNotes(Array.from(noteMap.values()).sort((a, b) => b.updatedAt - a.updatedAt));
        setVaultItems(Array.from(vaultMap.values()).sort((a, b) => b.createdAt - a.createdAt));
      }

      if (
        data.builderState &&
        typeof data.builderState === 'object' &&
        Array.isArray(data.builderState.files) &&
        data.builderState.files.length > 0
      ) {
        setBuilderState(data.builderState);
      }

      try {
        if (Array.isArray(data.builderProjects) && data.builderProjects.length > 0) {
          localStorage.setItem(
            'nexora_builder_projects_v1',
            JSON.stringify(data.builderProjects)
          );
        }
        if (Array.isArray(data.websiteProjects) && data.websiteProjects.length > 0) {
          localStorage.setItem(
            'nexora_website_projects_v1',
            JSON.stringify(data.websiteProjects)
          );
        }
      } catch {
        // Ignore storage quota errors
      }
    },
    [notes, syncThreadToCloud, syncWorkspaceItem, vaultItems]
  );

  const navItems: Array<{ id: AppMode; label: string; icon: React.ReactNode }> = [
    {
      id: 'chat',
      label: lang === 'ur' ? 'AI چیٹ' : lang === 'ar' ? 'الدردشة' : 'AI Chat',
      icon: <MessageSquare className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'tools',
      label: lang === 'ur' ? 'AI اسپیشل ٹولز' : lang === 'ar' ? 'أدوات الذكاء' : 'AI Studio Tools',
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'voice',
      label: lang === 'ur' ? 'لائیو وائس و ویڈیو کال' : lang === 'ar' ? 'مكالمة صوت وفيديو' : 'Live Voice & Video',
      icon: <Phone className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'builder',
      label: lang === 'ur' ? 'ایپ و ویب بلڈر' : lang === 'ar' ? 'منشئ التطبيقات' : 'App & Website Builder',
      icon: <Code2 className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'image',
      label: lang === 'ur' ? 'امیج اسٹوڈیو' : lang === 'ar' ? 'استوديو الصور' : 'Image Studio',
      icon: <ImageIcon className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'video',
      label: lang === 'ur' ? 'ویڈیو اسٹوڈیو' : lang === 'ar' ? 'استوديو الفيديو' : 'Video Studio',
      icon: <Film className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'utilities',
      label: lang === 'ur' ? 'نوٹس، کیلکولیٹر و والٹ' : lang === 'ar' ? 'الأدوات والملاحظات' : 'Utilities & Vault',
      icon: <Wrench className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'autonomous',
      label: lang === 'ur' ? 'خودکار AI ٹیم' : lang === 'ar' ? 'فريق الذكاء الذاتي' : 'Autonomous AI Team',
      icon: <Bot className="w-4 h-4 shrink-0 text-purple-400" />,
    },
    {
      id: 'admin',
      label: t.nav.admin,
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
    },
  ];

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Main NEXORA AI Header */}
      <header className="h-[56px] shrink-0 px-3 sm:px-4 bg-[var(--surface)] border-b border-[var(--border)] flex items-center justify-between gap-2 z-20">
        <div className="min-w-0">
          <div className="font-bold tracking-wide text-sm sm:text-base truncate">
            {t.brand}
          </div>
          <p className="text-[10px] text-[var(--muted)] truncate leading-none">
            by Abdullah Alam
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            id="menuBtn"
            aria-label="Menu"
            onClick={() => setMenuOpen(true)}
            className="min-h-[40px] px-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] hover:opacity-90 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium cursor-pointer"
          >
            <Menu className="w-4 h-4 shrink-0" />
            <span>{lang === 'ur' ? 'مینو' : lang === 'ar' ? 'القائمة' : 'Menu'}</span>
          </button>

          <button
            type="button"
            id="themeBtn"
            aria-label="Theme"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            className="min-h-[40px] px-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] hover:opacity-90 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 shrink-0" />
            ) : (
              <Moon className="w-4 h-4 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {theme === 'dark'
                ? lang === 'ur'
                  ? 'روشن'
                  : lang === 'ar'
                    ? 'فاتح'
                    : 'Light'
                : lang === 'ur'
                  ? 'تاریک'
                  : lang === 'ar'
                    ? 'داكن'
                    : 'Dark'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Active Workspace Stage */}
      <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {mode === 'chat' && (
          <ChatWorkspace
            lang={lang}
            t={t}
            authToken={authToken}
            activeThread={activeThread}
            streaming={isGenerating}
            errorMsg={chatError}
            onDismissError={() => setChatError('')}
            onUpdateThread={handleUpdateThread}
            onRegenerate={() => void handleRegenerate()}
            onOpenArtifactInBuilder={(artifact) => {
              const files = artifact.files?.length
                ? artifact.files.map((f) => ({ ...f }))
                : [
                    {
                      path: artifact.entryFile || 'index.html',
                      content: '<!DOCTYPE html><html><body><h1>NEXORA</h1></body></html>',
                    },
                  ];
              setBuilderState({
                projectName: artifact.projectName || 'Chat Project',
                framework: artifact.framework || 'html-js',
                entryFile: artifact.entryFile || 'index.html',
                files,
                summary: artifact.prompt || 'Loaded from Chat',
              });
              setMode('builder');
            }}
            onSaveToVault={handleSaveToVault}
          />
        )}

        {mode === 'tools' && (
          <div className="flex-1 overflow-y-auto px-3 sm:px-4">
            <div className="max-w-[920px] mx-auto w-full py-4 space-y-4">
              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] pb-3">
                {(['research', 'coding', 'documents', 'writing', 'education', 'business'] as const).map(
                  (sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setToolsSection(sec)}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                        toolsSection === sec
                          ? 'bg-[var(--accent)] text-white'
                          : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      {t.nav[sec]}
                    </button>
                  )
                )}
              </div>
              <StudioModules
                section={toolsSection}
                lang={lang}
                t={t}
                authToken={authToken}
                provider={selectedProvider}
                model={selectedModel}
                onSaveOutput={(title, content, source) => {
                  handleSaveToVault({
                    title,
                    kind: 'text',
                    filename: `${title.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').slice(0, 32) || 'output'}.md`,
                    mimeType: 'text/markdown',
                    content,
                    source,
                  });
                }}
                onUsageChange={() => void refreshPlatformStatus()}
              />
            </div>
          </div>
        )}

        {mode === 'builder' && (
          <UnifiedBuilderWorkspace
            lang={lang}
            state={builderState}
            onChange={setBuilderState}
            building={isGenerating}
            errorMsg={builderError}
            onSaveToVault={handleSaveToVault}
            onFixErrors={handleFixBuilderErrors}
            signedIn={Boolean(user)}
            cloudBuilderProjects={cloudBuilderProjects}
            cloudWebsiteProjects={cloudWebsiteProjects}
            onSaveCloudProject={handleSaveCloudProject}
            onDeleteCloudProject={handleDeleteCloudProject}
            onRequireAuth={() => setAuthModalOpen(true)}
            onRunPrompt={(p) => void runBuilderFromPrompt(p, null)}
          />
        )}

        {mode === 'image' && (
          <UnifiedImageStudio
            lang={lang}
            state={imageState}
            onChange={setImageState}
            busy={isGenerating}
            errorMsg={imageError}
            onSendToChat={handleSendMediaToChat}
            onSaveToVault={handleSaveToVault}
            onRunPrompt={(p) => void runImageStudioFromPrompt(p, null)}
          />
        )}

        {mode === 'video' && (
          <UnifiedVideoStudio
            lang={lang}
            state={videoState}
            onChange={setVideoState}
            errorMsg={videoError}
            onSendToChat={handleSendMediaToChat}
            onSaveToVault={handleSaveToVault}
            onRunPrompt={(p) => void runVideoStudioFromPrompt(p, null)}
          />
        )}

        {mode === 'autonomous' && (
          <AutonomousTeamWorkspace
            lang={lang}
            authToken={authToken}
            onSaveToVault={handleSaveToVault}
            onOpenInBuilder={(code, projectName) => {
              setBuilderState({
                projectName,
                framework: 'html-js',
                entryFile: 'index.html',
                files: [{ path: 'index.html', content: code }],
                summary: 'Generated by Autonomous AI Team',
              });
              setMode('builder');
            }}
          />
        )}

        {mode === 'utilities' && (
          <UtilitiesWorkspace
            lang={lang}
            authToken={authToken}
            activeTab={utilityTab}
            onTabChange={setUtilityTab}
            notes={notes}
            onNotesChange={handleNotesChange}
            vaultItems={vaultItems}
            onVaultChange={handleVaultChange}
            calcExpression={calcExpression}
            onCalcExpressionChange={setCalcExpression}
            calcHistory={calcHistory}
            onEvaluateCalc={handleEvaluateCalc}
            onClearCalcHistory={() => setCalcHistory([])}
            angleMode={angleMode}
            onAngleModeChange={setAngleMode}
          />
        )}

        {mode === 'voice' && (
          <div className="flex-1 overflow-y-auto px-3 sm:px-4">
            <div className="max-w-[920px] mx-auto w-full py-4">
              <VoiceConversation
                lang={lang}
                t={t}
                authToken={authToken}
                onSaveOutput={(title, content, source) => {
                  handleSaveToVault({
                    title,
                    kind: 'note',
                    filename: `${title.toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.md`,
                    mimeType: 'text/markdown',
                    content,
                    source,
                  });
                }}
                onUsageChange={() => void refreshPlatformStatus()}
              />
            </div>
          </div>
        )}

        {mode === 'admin' && (
          <div className="flex-1 overflow-y-auto px-3 sm:px-4">
            <div className="max-w-[960px] mx-auto w-full py-4">
              <ProductivityAdmin
                section="admin"
                lang={lang}
                t={t}
                authToken={authToken}
                user={user}
                platformStatus={platformStatus}
                items={workspaceItemsForAdmin}
                threads={threads}
                onSaveItem={(item) => {
                  if (item.kind === 'note') {
                    handleNotesChange([
                      { id: item.id, title: item.title, content: item.content, pinned: false, updatedAt: item.updatedAt },
                      ...notes.filter((n) => n.id !== item.id),
                    ]);
                  } else {
                    handleVaultChange([
                      {
                        id: item.id,
                        title: item.title,
                        kind: 'text',
                        filename: `${item.title.slice(0, 32)}.txt`,
                        mimeType: 'text/plain',
                        content: item.content,
                        source: item.meta?.source || 'Workspace',
                        createdAt: item.updatedAt,
                      },
                      ...vaultItems.filter((v) => v.id !== item.id),
                    ]);
                  }
                }}
                onDeleteItem={(id) => {
                  handleNotesChange(notes.filter((n) => n.id !== id));
                  handleVaultChange(vaultItems.filter((v) => v.id !== id));
                }}
                onImportBackup={handleImportBackup}
                onAuthSuccess={(tok, nextUser) => {
                  setAuthToken(tok);
                  setUser(nextUser);
                  void (async () => {
                    await syncLocalGuestDataToCloud(tok);
                    await syncDownFromCloud(tok);
                    await refreshPlatformStatus(tok);
                  })();
                }}
                onSignOut={() => void handleSignOut()}
                onRefreshStatus={() => void refreshPlatformStatus()}
              />
            </div>
          </div>
        )}
      </main>

      {/* Balanced ChatGPT-Style Bottom Prompt Bar */}
      {mode !== 'voice' && mode !== 'admin' && (
        <PromptBar
          lang={lang}
          mode={mode}
          onModeChange={setMode}
          value={promptInput}
          onChange={setPromptInput}
          attachment={attachment}
          onAttachmentChange={handleAttachmentChange}
          isGenerating={isGenerating}
          onSubmit={() => void handlePromptSubmit()}
          onStop={handleStop}
          authToken={authToken}
          provider={selectedProvider}
          onProviderChange={(nextProv) => {
            setSelectedProvider(nextProv);
            setSelectedModel('auto');
          }}
          providers={platformStatus?.providers || []}
          model={selectedModel}
          onModelChange={setSelectedModel}
        />
      )}

      {!isOnline && (
        <div className="fixed top-16 start-3 z-30 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium shadow flex items-center gap-1.5">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>{t.common.offline}</span>
        </div>
      )}

      {/* Full Functional NEXORA AI Navigation & History Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMenuOpen(false)} />
          <aside className="relative w-80 max-w-[86vw] bg-[var(--surface)] h-full border-e border-[var(--border)] flex flex-col z-10">
            <div className="h-[56px] px-3.5 flex items-center justify-between border-b border-[var(--border)]">
              <div className="min-w-0">
                <span className="text-sm font-bold block truncate">{t.brand}</span>
                <span className="text-[11px] text-[var(--muted)] block truncate">by Abdullah Alam</span>
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setMenuOpen(false)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-[var(--surface-2)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Workspaces Navigation Menu */}
            <div className="p-3 space-y-1 border-b border-[var(--border)]">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] px-1">
                {lang === 'ur' ? 'ورک اسپیسز' : lang === 'ar' ? 'مساحات العمل' : 'Workspaces'}
              </span>
              {navItems.map((item) => {
                const active = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setMode(item.id);
                      setMenuOpen(false);
                    }}
                    className={`w-full min-h-[38px] px-2.5 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-white'
                        : 'hover:bg-[var(--surface-2)] text-[var(--text)]'
                    }`}
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* New Chat + Language + PWA Install */}
            <div className="p-3 space-y-2 border-b border-[var(--border)]">
              <button
                type="button"
                onClick={handleCreateThread}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] hover:opacity-90 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t.common.newThread}</span>
              </button>

              {!isInstalled && isInstallable && (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="w-full min-h-[38px] px-3 rounded-xl bg-[var(--accent)] text-white hover:opacity-95 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{t.common.installApp}</span>
                </button>
              )}

              {!isInstalled && isIOS && !isInstallable && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setIosGuideOpen(true);
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>{t.common.installIOS}</span>
                </button>
              )}

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--muted)]">
                  {lang === 'ur' ? 'زبان' : lang === 'ar' ? 'اللغة' : 'Language'}
                </span>
                <select
                  aria-label="Language"
                  value={lang}
                  onChange={(e) => setLang(e.target.value as Lang)}
                  className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium"
                >
                  <option value="en">English (LTR)</option>
                  <option value="ur">اردو (RTL)</option>
                  <option value="ar">العربية (RTL)</option>
                </select>
              </div>
            </div>

            {/* Local Chat History Management (Search, Switch, Rename, Delete) */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] px-1 pb-1">
                {t.unified.historyTitle}
              </div>
              <div className="pb-1.5">
                <input
                  id="threadSearchInput"
                  type="search"
                  dir="auto"
                  aria-label={t.common.searchPlaceholder}
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder={t.common.searchPlaceholder}
                  className="w-full min-h-[34px] px-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] placeholder:text-[var(--muted)]"
                />
              </div>
              {filteredDrawerThreads.length === 0 ? (
                <p className="text-xs text-[var(--muted)] px-2 py-3 text-center">
                  {t.common.noItems}
                </p>
              ) : (
                filteredDrawerThreads.map((th) => {
                const active = th.id === activeThread?.id && mode === 'chat';
                const isEditing = editingThreadId === th.id;
                return (
                  <div
                    key={th.id}
                    className={`flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-xl text-xs sm:text-sm ${
                      active ? 'bg-[var(--surface-2)] font-medium' : 'hover:bg-[var(--surface-2)]/60'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRenameThread(th.id, editingTitle);
                        }}
                        className="flex items-center gap-1 flex-1 min-w-0"
                      >
                        <input
                          autoFocus
                          dir="auto"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingThreadId(null);
                          }}
                          className="flex-1 min-w-0 min-h-[30px] px-2 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg)]"
                        />
                        <button
                          type="submit"
                          aria-label="Save title"
                          className="min-h-[30px] min-w-[30px] flex items-center justify-center text-emerald-500"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          dir="auto"
                          onClick={() => {
                            setActiveThreadId(th.id);
                            setMode('chat');
                            setMenuOpen(false);
                          }}
                          className="text-start truncate flex-1 min-h-[32px] cursor-pointer"
                        >
                          {th.title}
                        </button>
                        <button
                          type="button"
                          aria-label={t.common.rename}
                          onClick={() => {
                            setEditingThreadId(th.id);
                            setEditingTitle(th.title);
                          }}
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center text-[var(--muted)] hover:text-[var(--text)] shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {threads.length > 1 && (
                          <button
                            type="button"
                            aria-label={t.common.delete}
                            onClick={() => setPendingDeleteId(th.id)}
                            className="min-h-[32px] min-w-[32px] flex items-center justify-center text-[var(--muted)] hover:text-red-500 shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })
              )}
            </div>

            <div className="p-3 border-t border-[var(--border)]">
              {user ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium truncate">{user.name}</p>
                    <p className="text-[var(--muted)] truncate">{user.email}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={t.common.signOut}
                    onClick={() => void handleSignOut()}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t.common.signOut}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setAuthModalOpen(true);
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <User className="w-4 h-4" />
                  <span>{t.unified.accountSync}</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setAuthModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {authMode === 'login' ? t.common.signIn : t.common.register}
              </h3>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label={t.common.close}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2.5 cursor-pointer transition-colors shadow-sm"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.19v3.15C3.17 21.3 7.22 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.19C.43 8.1 0 9.98 0 12s.43 3.9 1.19 5.42l4.09-3.15z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.22 0 3.17 2.7 1.19 6.58l4.09 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                  />
                </svg>
                <span>{lang === 'ur' ? 'گوگل کے ساتھ جاری رکھیں' : lang === 'ar' ? 'المتابعة باستخدام جوجل' : 'Continue with Google'}</span>
              </button>

              <div className="relative flex py-0.5 items-center">
                <div className="flex-grow border-t border-[var(--border)]"></div>
                <span className="flex-shrink mx-3 text-[11px] text-[var(--muted)] uppercase tracking-wider">
                  {lang === 'ur' ? 'یا ای میل' : lang === 'ar' ? 'أو البريد' : 'Or Email'}
                </span>
                <div className="flex-grow border-t border-[var(--border)]"></div>
              </div>
            </div>

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              {authMode === 'register' && (
                <input
                  type="text"
                  dir="auto"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder={lang === 'ur' ? 'نام' : lang === 'ar' ? 'الاسم الكامل' : 'Name'}
                  className="w-full min-h-[42px] px-3 text-sm rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
                />
              )}
              <input
                type="email"
                dir="ltr"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder={lang === 'ur' ? 'ای میل' : lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
                className="w-full min-h-[42px] px-3 text-sm rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
              />
              <input
                type="password"
                dir="ltr"
                required
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder={lang === 'ur' ? 'پاس ورڈ' : lang === 'ar' ? 'كلمة المرور' : 'Password'}
                className="w-full min-h-[42px] px-3 text-sm rounded-xl border border-[var(--border)] bg-[var(--surface-2)]"
              />
              {authError && <p className="text-xs text-red-500">{authError}</p>}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[42px] rounded-xl bg-[var(--accent)] text-white text-sm font-medium"
              >
                {authBusy ? t.common.loading : authMode === 'login' ? t.common.signIn : t.common.register}
              </button>
            </form>
            <button
              type="button"
              onClick={() => {
                setAuthError('');
                setAuthMode((m) => (m === 'login' ? 'register' : 'login'));
              }}
              className="w-full text-xs text-[var(--accent)] hover:underline"
            >
              {authMode === 'login' ? t.common.register : t.common.signIn}
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDeleteId)}
        title={t.common.confirmDelete}
        message={t.common.confirmDelete}
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        destructive
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => {
          const id = pendingDeleteId;
          setPendingDeleteId(null);
          if (id) handleDeleteThread(id);
        }}
      />

      {iosGuideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setIosGuideOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{t.common.iosGuideTitle}</h3>
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                aria-label={t.common.close}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p dir="auto" className="text-xs text-[var(--muted)] leading-relaxed">
              {t.common.iosGuideSteps}
            </p>
            <button
              type="button"
              onClick={() => setIosGuideOpen(false)}
              className="w-full min-h-[38px] rounded-xl bg-[var(--accent)] text-white text-xs font-semibold"
            >
              {t.common.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
