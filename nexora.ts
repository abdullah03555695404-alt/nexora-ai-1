export type Lang = 'en' | 'ur' | 'ar';
export type Theme = 'light' | 'dark';
export type AppMode = 'chat' | 'tools' | 'builder' | 'image' | 'video' | 'utilities' | 'voice' | 'admin' | 'autonomous';

export interface BuilderCloudProject {
  id: string;
  name: string;
  framework: 'html-js' | 'typescript' | 'react-ts';
  description: string;
  files: ArtifactFile[];
  entryFile: string;
  updatedAt: number;
}

export interface WebsiteCloudProject {
  id: string;
  name: string;
  category: 'landing' | 'business' | 'dashboard' | 'form' | 'educational';
  stack: 'html-css-js' | 'react-ts';
  siteLang: Lang;
  designStyle: string;
  description: string;
  files: ArtifactFile[];
  lockedPaths: string[];
  manualEditedPaths: string[];
  entryFile: string;
  updatedAt: number;
}

export interface AttachmentPayload {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  base64: string;
  textContent?: string;
}

export interface NoteEntry {
  id: string;
  title: string;
  content: string;
  pinned?: boolean;
  updatedAt: number;
}

export interface VaultItem {
  id: string;
  title: string;
  kind: 'code' | 'note' | 'image' | 'video' | 'text';
  filename: string;
  mimeType: string;
  content: string;
  source: string;
  createdAt: number;
}

export type SectionId =
  | 'hub'
  | 'chat'
  | 'research'
  | 'coding'
  | 'builder'
  | 'website'
  | 'documents'
  | 'writing'
  | 'education'
  | 'business'
  | 'notes'
  | 'voice'
  | 'image'
  | 'video'
  | 'files'
  | 'admin';

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'anthropic' | 'ollama';
export type ProviderSelectId = ProviderId | 'auto';
export type ProviderStatusState =
  | 'connected'
  | 'configured'
  | 'available'
  | 'temporarily_limited'
  | 'invalid_credentials'
  | 'not_configured';

export interface ArtifactFile {
  path: string;
  content: string;
}

export interface ChatArtifact {
  kind: 'app' | 'website' | 'image' | 'video';
  projectName?: string;
  framework?: 'html-js' | 'typescript' | 'react-ts';
  entryFile?: string;
  files?: ArtifactFile[];
  prompt?: string;
  imageDataUrl?: string;
  enhancedPrompt?: string;
  requiresPaidKey?: boolean;
  videoProvider?: string;
  videoJobId?: string;
  videoStatus?: 'processing' | 'completed' | 'failed';
  videoUrl?: string;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  statusLabel?: string;
  artifact?: ChatArtifact;
  imageBase64?: string;
  imageMimeType?: string;
  model?: string;
  provider?: ProviderId;
  requestedProvider?: ProviderSelectId;
  failoverUsed?: boolean;
  failoverFrom?: ProviderId;
  failoverReason?: string;
  latencyMs?: number;
  createdAt: number;
}

export interface ChatThread {
  id: string;
  title: string;
  provider: ProviderId;
  model: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface WorkspaceItem {
  id: string;
  kind: 'file' | 'note' | 'task';
  title: string;
  content: string;
  meta: {
    done?: boolean;
    priority?: 'low' | 'medium' | 'high';
    source?: string;
    language?: string;
  };
  updatedAt: number;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'member' | 'admin';
  status?: 'active' | 'disabled';
  daily_limit_override?: number | null;
  created_at: number;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  configured: boolean;
  status?: ProviderStatusState;
  statusLabel?: string;
  cooldownRemainingSec?: number;
  lastLatencyMs?: number | null;
  lastError?: string | null;
  defaultModel?: string;
  supportsVision?: boolean;
  freeTierFriendly?: boolean;
  models: string[];
  note: string;
}

export interface RateLimits {
  perMinute: number;
  perDay: number;
}

export interface PlatformStatus {
  providers: ProviderInfo[];
  role: 'guest' | 'member' | 'admin';
  limits: RateLimits;
  dailyUsed: number;
  cooldowns: Record<string, number>;
  architecture: Array<{ path: string; role: string }>;
}
