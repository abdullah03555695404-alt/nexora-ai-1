import { env } from '../config/env.ts';
import {
  buildModelConfig,
  formatGeminiError,
  getActiveGeminiModel,
  getAlternateGeminiModel,
  getGeminiClient,
  isQuotaOrRateError,
  isTransientModelError,
  markModelCooldown,
  withTimeout,
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
} from './geminiClient.ts';

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'anthropic' | 'ollama';
export type ProviderSelectId = ProviderId | 'auto';

export type ProviderStatusState =
  | 'configured'
  | 'connected'
  | 'available'
  | 'temporarily_limited'
  | 'invalid_credentials'
  | 'not_configured';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  configured: boolean;
  status: ProviderStatusState;
  statusLabel: string;
  cooldownRemainingSec: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  models: string[];
  defaultModel: string;
  supportsVision: boolean;
  freeTierFriendly: boolean;
  note: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface FailoverMeta {
  requestedProvider: ProviderSelectId;
  failoverUsed: boolean;
  failoverFrom?: ProviderId;
  failoverReason?: string;
}

interface ProviderRuntimeState {
  status: ProviderStatusState;
  cooldownUntil: number;
  lastCheckedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

const providerStates = new Map<ProviderId, ProviderR¶»§q«^