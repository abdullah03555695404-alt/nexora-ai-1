import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { ChatArtifact, ChatMessage, ChatThread, Lang, VaultItem } from '../types/nexora';
import { apiFetch } from '../utils/api';
import { InlineArtifactCard } from './InlineArtifactCard';
import { MarkdownView } from './MarkdownView';

interface ChatWorkspaceProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  activeThread: ChatThread | null;
  streaming: boolean;
  errorMsg: string;
  onDismissError: () => void;
  onUpdateThread: (thread: ChatThread) => void;
  onRegenerate: () => void;
  onOpenArtifactInBuilder?: (artifact: ChatArtifact) => void;
  onSaveToVault?: (item: Omit<VaultItem, 'id' | 'createdAt'>) => void;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  lang,
  t,
  authToken,
  activeThread,
  streaming,
  errorMsg,
  onDismissError,
  onUpdateThread,
  onRegenerate,
  onOpenArtifactInBuilder,
  onSaveToVault,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [savedVaultId, setSavedVaultId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);

  const exportThread = (format: 'md' | 'txt' | 'json') => {
    if (!activeThread) return;
    let content = '';
    let mimeType = 'text/plain';
    let ext = 'txt';
    if (format === 'json') {
      content = JSON.stringify(activeThread, null, 2);
      mimeType = 'application/json';
      ext = 'json';
    } else if (format === 'md') {
      mimeType = 'text/markdown';
      ext = 'md';
      content = `# ${activeThread.title || 'Chat'}\n\nDate: ${new Date(activeThread.updatedAt).toLocaleString()}\n\n---\n\n`;
      for (const m of activeThread.messages) {
        content += `### ${m.role === 'user' ? 'User' : 'NEXORA AI'}\n\n${m.text}\n\n`;
      }
    } else {
      content = `${activeThread.title || 'Chat'}\nDate: ${new Date(activeThread.updatedAt).toLocaleString()}\n\n`;
      for (const m of activeThread.messages) {
        content += `[${m.role === 'user' ? 'User' : 'NEXORA AI'}]:\n${m.text}\n\n`;
      }
    }
    const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeThread.title || 'chat').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    return () => {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThread?.messages.length, streaming]);

  const speakMessage = async (msg: ChatMessage) => {
    if (!msg.text.trim()) return;
    if (speakingId === msg.id) {
      ttsAudioRef.current?.pause();
      ttsAudioRef.current = null;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setSpeakingId(null);
      return;
    }

    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    setSpeakingId(msg.id);
    try {
      const resp = await apiFetch(
        '/api/voice/tts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: msg.text.slice(0, 1200), voice: 'Kore' }),
        },
        authToken
      );
      const data = (await resp.json()) as { audioBase64?: string; error?: string };
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || 'TTS unavailable');
      }
      const audio = new Audio(`data:audio/wav;base64,${data.audioBase64}`);
      ttsAudioRef.current = audio;
      audio.onended = () => {
        ttsAudioRef.current = null;
        setSpeakingId(null);
      };
      audio.onerror = () => {
        ttsAudioRef.current = null;
        setSpeakingId(null);
      };
      await audio.play();
    } catch {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(msg.text.slice(0, 1200));
        utter.lang = lang === 'ur' ? 'ur-PK' : lang === 'ar' ? 'ar-SA' : 'en-US';
        utter.onend = () => setSpeakingId(null);
        utter.onerror = () => setSpeakingId(null);
        window.speechSynthesis.speak(utter);
      } else {
        setSpeakingId(null);
      }
    }
  };

  const messages = activeThread?.messages || [];

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-4">
      <div className="max-w-[820px] mx-auto w-full py-4 space-y-5">
        {errorMsg && (
          <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 flex items-center justify-between gap-2">
            <span dir="auto" className="break-words min-w-0">
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={onDismissError}
              aria-label={t.common.close}
              className="min-h-[28px] min-w-[28px] flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeThread && messages.length > 0 && (
          <div className="flex items-center justify-between pb-2 border-b border-[var(--border)] text-xs text-[var(--muted)]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[var(--text)] truncate max-w-[200px] sm:max-w-md">
                {activeThread.title || (lang === 'ur' ? 'گفتگو' : lang === 'ar' ? 'محادثة' : 'Chat')}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)] shrink-0">
                {messages.length} {lang === 'ur' ? 'پیغامات' : lang === 'ar' ? 'رسائل' : 'msgs'}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => exportThread('md')}
                title="Export Markdown (.md)"
                className="px-2 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>MD</span>
              </button>
              <button
                type="button"
                onClick={() => exportThread('txt')}
                title="Export Text (.txt)"
                className="px-2 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <FileText className="w-3 h-3" />
                <span>TXT</span>
              </button>
              <button
                type="button"
                onClick={() => exportThread('json')}
                title="Export JSON (.json)"
                className="px-2 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>JSON</span>
              </button>
            </div>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="min-h-[52vh] flex flex-col items-center justify-center text-center px-3 space-y-2.5">
            <div
              dir="auto"
              className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 max-w-lg w-full space-y-2"
            >
              <h2 className="text-xl sm:text-2xl font-bold text-[var(--text)] [text-wrap:balance]">
                {t.unified.greeting}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--muted)] [text-wrap:balance]">
                {lang === 'ur'
                  ? 'نیچے سے اردو یا انگریزی میں سوال پوچھیں، تصویر لگائیں، یا موڈ مینو سے بلڈر، اسٹوڈیو یا یوٹیلیٹیز منتخب کریں۔'
                  : lang === 'ar'
                    ? 'اطرح سؤالاً أو أرفق ملفاً أو اختر الأداة المناسبة من شريط الإدخال بالأسفل.'
                    : 'Ask anything in English, Urdu, or Arabic—or switch tools in the bottom bar for Builder, Image/Video Studio, and Utilities.'}
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isLast = idx === messages.length - 1;
            return (
              <div
                key={msg.id}
                className={`flex flex-col min-w-0 ${isUser ? 'items-end' : 'items-start'}`}
              >
                {isUser ? (
                  <div className="max-w-[90%] sm:max-w-[80%] flex flex-col items-end group">
                    <div
                      dir="auto"
                      className="rounded-2xl bg-[var(--accent)] text-white px-4 py-2.5 text-sm sm:text-[15px] leading-relaxed break-words"
                    >
                      {msg.imageBase64 && (
                        <img
                          src={`data:${msg.imageMimeType || 'image/png'};base64,${msg.imageBase64}`}
                          alt="Attached"
                          referrerPolicy="no-referrer"
                          className="max-h-52 rounded-xl mb-2 object-contain"
                        />
                      )}
                      <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                    </div>
                    <div className="flex items-center gap-2 mt-1 opacity-80 sm:opacity-0 group-hover:opacity-100 transition-opacity text-[11px] text-[var(--muted)]">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard?.writeText(msg.text);
                            setCopiedId(msg.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          } catch {
                            // Clipboard unavailable
                          }
                        }}
                        className="inline-flex items-center gap-1 hover:text-[var(--text)] cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedId === msg.id ? t.common.copied : t.common.copy}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="w-full min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 space-y-2.5">
                    {msg.statusLabel && !msg.text && !msg.artifact && (
                      <div className="inline-flex items-center gap-2 text-xs sm:text-sm text-[var(--muted)]">
                        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />
                        <span>{msg.statusLabel}</span>
                      </div>
                    )}

                    {msg.imageBase64 && (
                      <img
                        src={`data:${msg.imageMimeType || 'image/png'};base64,${msg.imageBase64}`}
                        alt="Generated visual"
                        referrerPolicy="no-referrer"
                        className="max-h-80 rounded-xl border border-[var(--border)] object-contain"
                      />
                    )}

                    {msg.text && (
                      <MarkdownView
                        text={msg.text}
                        copyLabel={t.common.copy}
                        copiedLabel={t.common.copied}
                      />
                    )}

                    {msg.artifact && activeThread && (
                      <InlineArtifactCard
                        artifact={msg.artifact}
                        lang={lang}
                        authToken={authToken}
                        onOpenInBuilder={onOpenArtifactInBuilder}
                        onUpdateArtifact={(nextArtifact) => {
                          onUpdateThread({
                            ...activeThread,
                            messages: activeThread.messages.map((m) =>
                              m.id === msg.id ? { ...m, artifact: nextArtifact } : m
                            ),
                            updatedAt: Date.now(),
                          });
                        }}
                      />
                    )}

                    {(msg.provider || msg.failoverUsed) && !(streaming && isLast) && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--muted)] tabular-nums">
                        {msg.provider && <span className="font-medium uppercase">{msg.provider}</span>}
                        {msg.model && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{msg.model}</span>
                          </>
                        )}
                        {typeof msg.latencyMs === 'number' && msg.latencyMs > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{msg.latencyMs}ms</span>
                          </>
                        )}
                        {msg.failoverUsed && msg.failoverFrom && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-600 dark:text-amber-400">
                              {lang === 'ur'
                                ? `${msg.failoverFrom} دستیاب نہ ہونے پر خودکار طور پر ${msg.provider} پر منتقل`
                                : lang === 'ar'
                                  ? `تم التبديل تلقائياً من ${msg.failoverFrom} إلى ${msg.provider}`
                                  : `Failover: switched from ${msg.failoverFrom} to ${msg.provider}`}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {(msg.text || msg.artifact) && !(streaming && isLast) && (
                      <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-[var(--border)] text-xs text-[var(--muted)]">
                        {msg.text && (
                          <>
                            <button
                              type="button"
                              onClick={() => void speakMessage(msg)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
                            >
                              {speakingId === msg.id ? (
                                <VolumeX className="w-3.5 h-3.5 text-[var(--accent)]" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {speakingId === msg.id
                                  ? t.unified.listening
                                  : lang === 'ur'
                                    ? 'سنیں'
                                    : lang === 'ar'
                                      ? 'استمع'
                                      : 'Read Aloud'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard?.writeText(msg.text);
                                  setCopiedId(msg.id);
                                  setTimeout(() => setCopiedId(null), 1500);
                                } catch {
                                  // Clipboard unavailable
                                }
                              }}
                              className="min-h-[36px] inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedId === msg.id ? t.common.copied : t.common.copy}</span>
                            </button>

                            {onSaveToVault && (
                              <button
                                type="button"
                                onClick={() => {
                                  const isCode = Boolean(msg.artifact || msg.text.includes('```'));
                                  onSaveToVault({
                                    title: activeThread?.title ? `${activeThread.title} (Snippet)` : 'AI Response',
                                    content: msg.text,
                                    kind: isCode ? 'code' : 'note',
                                    filename: `snippet-${Date.now()}.${isCode ? 'html' : 'md'}`,
                                    mimeType: isCode ? 'text/html' : 'text/markdown',
                                    source: 'Chat Workspace',
                                  });
                                  setSavedVaultId(msg.id);
                                  setTimeout(() => setSavedVaultId(null), 2000);
                                }}
                                className="min-h-[36px] inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
                              >
                                {savedVaultId === msg.id ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                                    <span className="text-emerald-500">
                                      {lang === 'ur' ? 'محفوظ ہوگیا' : lang === 'ar' ? 'تم الحفظ' : 'Saved to Vault'}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Archive className="w-3.5 h-3.5" />
                                    <span>
                                      {lang === 'ur' ? 'والٹ میں محفوظ کریں' : lang === 'ar' ? 'حفظ في الخزنة' : 'Save to Vault'}
                                    </span>
                                  </>
                                )}
                              </button>
                            )}

                            {onOpenArtifactInBuilder &&
                              (msg.artifact ||
                                msg.text.includes('```html') ||
                                msg.text.includes('<!DOCTYPE') ||
                                msg.text.includes('<html')) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (msg.artifact) {
                                      onOpenArtifactInBuilder(msg.artifact);
                                    } else {
                                      const match = msg.text.match(/```(?:html|xml)?\s*([\s\S]*?)```/i);
                                      const code = match ? match[1].trim() : msg.text;
                                      onOpenArtifactInBuilder({
                                        kind: 'app',
                                        projectName: activeThread?.title || 'Extracted Component',
                                        framework: 'html-js',
                                        entryFile: 'index.html',
                                        files: [{ path: 'index.html', content: code }],
                                        prompt: 'Extracted from Chat',
                                      });
                                    }
                                  }}
                                  className="min-h-[36px] inline-flex items-center gap-1.5 text-[var(--accent)] hover:opacity-90 font-medium cursor-pointer"
                                >
                                  <Code2 className="w-3.5 h-3.5" />
                                  <span>
                                    {lang === 'ur' ? 'بلڈر میں کھولیں' : lang === 'ar' ? 'فتح في الباني' : 'Open in Builder'}
                                  </span>
                                </button>
                              )}
                          </>
                        )}

                        {isLast && (
                          <button
                            type="button"
                            onClick={onRegenerate}
                            className="min-h-[32px] inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t.common.regenerate}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
};
