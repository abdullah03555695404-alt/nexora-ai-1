import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Square,
  X,
} from 'lucide-react';
import type {
  AppMode,
  AttachmentPayload,
  Lang,
  ProviderInfo,
  ProviderSelectId,
} from '../types/nexora';
import { apiFetch } from '../utils/api';

interface PromptBarProps {
  lang: Lang;
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  value: string;
  onChange: (value: string) => void;
  attachment: AttachmentPayload | null;
  onAttachmentChange: (att: AttachmentPayload | null) => void;
  isGenerating: boolean;
  onSubmit: () => void;
  onStop: () => void;
  authToken: string | null;
  provider?: ProviderSelectId;
  onProviderChange?: (provider: ProviderSelectId) => void;
  providers?: ProviderInfo[];
  model?: string;
  onModelChange?: (model: string) => void;
}

const MODE_LABELS: Record<Lang, Record<AppMode, string>> = {
  en: {
    chat: 'Chat',
    tools: 'AI Tools',
    builder: 'Builder',
    image: 'Image Studio',
    video: 'Video Studio',
    utilities: 'Utilities',
    voice: 'Live Voice / Video',
    admin: 'Account & Admin',
    autonomous: 'Autonomous AI Team',
  },
  ur: {
    chat: 'چیٹ',
    tools: 'AI ٹولز',
    builder: 'بلڈر',
    image: 'امیج اسٹوڈیو',
    video: 'ویڈیو اسٹوڈیو',
    utilities: 'یوٹیلیٹیز',
    voice: 'لائیو وائس و ویڈیو',
    admin: 'اکاؤنٹ و ایڈمن',
    autonomous: 'خودکار AI ٹیم',
  },
  ar: {
    chat: 'الدردشة',
    tools: 'أدوات الذكاء',
    builder: 'البناء',
    image: 'استوديو الصور',
    video: 'استوديو الفيديو',
    utilities: 'الأدوات',
    voice: 'صوت وفيديو مباشر',
    admin: 'الحساب والإدارة',
    autonomous: 'فريق الذكاء الذاتي',
  },
};

const PLACEHOLDERS: Record<Lang, Record<AppMode, string>> = {
  en: {
    chat: 'Message NEXORA AI...',
    tools: 'Use the AI Tools tabs above or switch back to Chat...',
    builder: 'Describe the app or website to build or update...',
    image: 'Describe the image to generate or edit...',
    video: 'Describe the video scene and camera motion...',
    utilities: 'Quick note text or math expression...',
    voice: 'Message NEXORA AI...',
    admin: 'Message NEXORA AI...',
    autonomous: 'Enter goal for the Autonomous AI Team above...',
  },
  ur: {
    chat: 'NEXORA AI کو پیغام لکھیں...',
    tools: 'اوپر AI ٹولز استعمال کریں یا چیٹ میں واپس آئیں...',
    builder: 'جو ایپ یا ویب سائٹ بنوانی ہو لکھیں...',
    image: 'تصویر کا منظر یا تبدیلی لکھیں...',
    video: 'ویڈیو کا منظر اور موشن لکھیں...',
    utilities: 'فوری نوٹ یا حساب کا سوال لکھیں...',
    voice: 'NEXORA AI کو پیغام لکھیں...',
    admin: 'NEXORA AI کو پیغام لکھیں...',
    autonomous: 'خودکار AI ٹیم کے لیے ہدف اوپر درج کریں...',
  },
  ar: {
    chat: 'أرسل رسالة إلى NEXORA AI...',
    tools: 'استخدم أدوات الذكاء أعلاه أو عد إلى الدردشة...',
    builder: 'صف التطبيق أو الموقع الذي تريد بناءه...',
    image: 'صف الصورة المطلوب إنشاؤها أو تعديلها...',
    video: 'صف مشهد الفيديو وحركة الكاميرا...',
    utilities: 'أضف ملاحظة سريعة أو عملية حسابية...',
    voice: 'أرسل رسالة إلى NEXORA AI...',
    admin: 'أرسل رسالة إلى NEXORA AI...',
    autonomous: 'أدخل هدف فريق الذكاء الاصطناعي المستقل...',
  },
};

export const PromptBar: React.FC<PromptBarProps> = ({
  lang,
  mode,
  onModeChange,
  value,
  onChange,
  attachment,
  onAttachmentChange,
  isGenerating,
  onSubmit,
  onStop,
  authToken,
  provider = 'auto',
  onProviderChange,
  providers = [],
  model = 'auto',
  onModelChange,
}) => {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [interimText, setInterimText] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [value]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        try {
          mediaRecRef.current.stop();
        } catch {
          // Ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVoiceError('');

    if (file.size > 10 * 1024 * 1024) {
      setVoiceError(
        lang === 'ur'
          ? 'فائل 10 MB سے کم ہونی چاہیے۔'
          : lang === 'ar'
            ? 'يجب أن يكون حجم الملف أقل من 10 ميجابايت.'
            : 'File must be smaller than 10 MB.'
      );
      return;
    }

    const lower = file.name.toLowerCase();
    const isImage = file.type.startsWith('image/');
    const isOffice = lower.endsWith('.docx') || lower.endsWith('.xlsx');
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');

    if (isImage) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
        onAttachmentChange({
          id: crypto.randomUUID(),
          name: file.name,
          mimeType: file.type || 'image/png',
          dataUrl,
          base64,
        });
      };
      reader.readAsDataURL(file);
      return;
    }

    if (isOffice || isPdf) {
      setParsingFile(true);
      try {
        const dataUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.readAsDataURL(file);
        });
        if (isOffice) {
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
          if (!resp.ok) throw new Error(data.error || 'Unable to parse document.');
          onAttachmentChange({
            id: crypto.randomUUID(),
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            dataUrl: '',
            base64: '',
            textContent: (data.text || '').slice(0, 60000),
          });
        } else {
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
          if (!resp.ok) throw new Error(data.error || 'PDF extraction failed.');
          onAttachmentChange({
            id: crypto.randomUUID(),
            name: file.name,
            mimeType: 'application/pdf',
            dataUrl: '',
            base64: '',
            textContent: (data.text || '').slice(0, 60000),
          });
        }
      } catch (err) {
        setVoiceError(err instanceof Error ? err.message : 'Unable to parse attached document.');
      } finally {
        setParsingFile(false);
      }
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const textContent = String(reader.result || '').slice(0, 40000);
      onAttachmentChange({
        id: crypto.randomUUID(),
        name: file.name,
        mimeType: file.type || 'text/plain',
        dataUrl: '',
        base64: '',
        textContent,
      });
    };
    reader.readAsText(file);
  };

  const toggleVoice = async () => {
    if (listening) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      }
      setListening(false);
      setInterimText('');
      return;
    }

    setVoiceError('');
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec() as {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          onresult: (ev: {
            resultIndex: number;
            results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
          }) => void;
          onerror: () => void;
          onend: () => void;
          start: () => void;
          stop: () => void;
        };
        rec.lang = lang === 'ur' ? 'ur-PK' : lang === 'ar' ? 'ar-SA' : 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          let finals = '';
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const item = ev.results[i];
            const text = item[0]?.transcript || '';
            if (item.isFinal) finals += (finals ? ' ' : '') + text;
            else interim += text;
          }
          if (finals.trim()) {
            onChange(value.trim() ? `${value.trim()} ${finals.trim()}` : finals.trim());
          }
          setInterimText(interim);
        };
        rec.onerror = () => {
          setListening(false);
          setInterimText('');
        };
        rec.onend = () => {
          setListening(false);
          setInterimText('');
        };
        recognitionRef.current = rec;
        setListening(true);
        rec.start();
        return;
      } catch {
        // Fallback to MediaRecorder
      }
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError(
        lang === 'ur'
          ? 'اس براؤزر میں وائس ان پٹ دستیاب نہیں ہے۔'
          : lang === 'ar'
            ? 'الإدخال الصوتي غير متاح في هذا المتصفح.'
            : 'Microphone voice input is not available in this browser.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        mediaStreamRef.current = null;
        mediaRecRef.current = null;
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (blob.size < 400) return;

        setTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result || ''));
            r.readAsDataURL(blob);
          });
          const resp = await apiFetch(
            '/api/voice/transcribe',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64: dataUrl,
                mimeType: blob.type || 'audio/webm',
                lang,
              }),
            },
            authToken
          );
          const data = (await resp.json()) as { text?: string; error?: string };
          if (!resp.ok) throw new Error(data.error || 'Voice transcription failed');
          if (data.text) {
            onChange(value.trim() ? `${value.trim()} ${data.text.trim()}` : data.text.trim());
          }
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setVoiceError(
        lang === 'ur'
          ? 'مائیکروفون کی اجازت دستیاب نہیں ہے۔'
          : lang === 'ar'
            ? 'إذن الميكروفون مرفوض أو غير متاح.'
            : 'Microphone permission denied or unavailable.'
      );
    }
  };

  const canSend = Boolean((value.trim() || attachment) && !parsingFile);
  const modeLabels = MODE_LABELS[lang];
  const placeholder = PLACEHOLDERS[lang][mode];
  const showProviderSelect =
    Boolean(onProviderChange) && (mode === 'chat' || mode === 'builder' || mode === 'tools');

  return (
    <div className="shrink-0 w-full bg-[var(--bg)] border-t border-[var(--border)] px-2.5 sm:px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="max-w-[820px] mx-auto w-full">
        {voiceError && (
          <div className="mb-1.5 px-3 py-1.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 flex items-center justify-between gap-2">
            <span dir="auto" className="truncate">
              {voiceError}
            </span>
            <button
              type="button"
              onClick={() => setVoiceError('')}
              aria-label="Close"
              className="p-0.5 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-sm flex flex-col gap-2">
          {attachment && (
            <div className="flex items-center gap-2 px-2 py-1 rounded-xl bg-[var(--surface-2)] text-xs">
              {attachment.dataUrl ? (
                <ImageIcon className="w-4 h-4 text-[var(--accent)] shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-[var(--accent)] shrink-0" />
              )}
              <span className="truncate flex-1">{attachment.name}</span>
              <button
                type="button"
                aria-label="Remove attachment"
                onClick={() => onAttachmentChange(null)}
                className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg hover:text-red-500"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {(interimText || transcribing || parsingFile) && (
            <div dir="auto" className="text-xs text-[var(--accent)] px-1">
              {parsingFile
                ? lang === 'ur'
                  ? 'دستاویز پڑھی جا رہی ہے...'
                  : lang === 'ar'
                    ? 'جارٍ قراءة المستند...'
                    : 'Parsing attached document...'
                : transcribing
                  ? lang === 'ur'
                    ? 'آواز لکھی جا رہی ہے...'
                    : lang === 'ar'
                      ? 'جارٍ تحويل الصوت إلى نص...'
                      : 'Transcribing voice...'
                  : interimText}
            </div>
          )}

          <textarea
            ref={textareaRef}
            id="promptInput"
            rows={1}
            dir="auto"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!isGenerating && canSend) onSubmit();
              }
            }}
            placeholder={placeholder}
            className="w-full min-h-[42px] max-h-[150px] resize-none border-0 outline-none bg-transparent text-sm sm:text-[15px] leading-relaxed text-[var(--text)] placeholder:text-[var(--muted)]"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.html,.css,.js,.ts,.tsx,.py"
                onChange={(ev) => void handleFilePick(ev)}
                className="hidden"
              />
              <button
                type="button"
                id="attachBtn"
                aria-label="Attach"
                title="Attach image, PDF, Word, Excel, or text"
                disabled={parsingFile}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] px-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] inline-flex items-center gap-1.5 text-xs font-medium shrink-0 cursor-pointer whitespace-nowrap"
              >
                <Paperclip className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">
                  {lang === 'ur' ? 'فائل' : lang === 'ar' ? 'إرفاق' : 'Attach'}
                </span>
              </button>

              <button
                type="button"
                id="voiceBtn"
                aria-label="Voice"
                title="Voice"
                disabled={transcribing}
                onClick={() => void toggleVoice()}
                className={`min-h-[40px] px-2.5 rounded-[10px] border inline-flex items-center gap-1.5 text-xs font-medium shrink-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  listening
                    ? 'border-red-500 bg-red-600 text-white'
                    : 'border-[var(--border)] bg-[var(--surface-2)] hover:opacity-90'
                }`}
              >
                {listening ? (
                  <MicOff className="w-4 h-4 shrink-0" />
                ) : (
                  <Mic className="w-4 h-4 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {listening
                    ? lang === 'ur'
                      ? 'رکیں'
                      : lang === 'ar'
                        ? 'إيقاف'
                        : 'Stop'
                    : lang === 'ur'
                      ? 'آواز'
                      : lang === 'ar'
                        ? 'صوت'
                        : 'Voice'}
                </span>
              </button>

              <select
                id="modeSelect"
                aria-label="Mode or Tools"
                value={mode}
                onChange={(e) => onModeChange(e.target.value as AppMode)}
                className="min-h-[40px] max-w-[132px] sm:max-w-none px-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <option value="chat">{modeLabels.chat}</option>
                <option value="tools">{modeLabels.tools}</option>
                <option value="builder">{modeLabels.builder}</option>
                <option value="image">{modeLabels.image}</option>
                <option value="video">{modeLabels.video}</option>
                <option value="utilities">{modeLabels.utilities}</option>
                <option value="voice">{modeLabels.voice}</option>
              </select>

              {showProviderSelect && onProviderChange && (
                <select
                  id="providerSelect"
                  aria-label="AI Provider"
                  value={provider}
                  onChange={(e) => onProviderChange(e.target.value as ProviderSelectId)}
                  className="min-h-[40px] max-w-[136px] sm:max-w-[180px] px-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <option value="auto">
                    {lang === 'ur'
                      ? 'آٹو (فیل اوور)'
                      : lang === 'ar'
                        ? 'تلقائي (احتياطي)'
                        : 'Auto (Failover)'}
                  </option>
                  {providers.length > 0 ? (
                    providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                        {p.statusLabel
                          ? ` (${p.statusLabel})`
                          : p.configured
                            ? ''
                            : ' (Off)'}
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="gemini">Google Gemini</option>
                      <option value="groq">Groq</option>
                      <option value="openrouter">OpenRouter</option>
                      <option value="openai">OpenAI</option>
                      <option value="anthropic">Anthropic</option>
                      <option value="ollama">Ollama (Local)</option>
                    </>
                  )}
                </select>
              )}

              {showProviderSelect && onModelChange && (() => {
                const fallbackModelsByProv: Record<string, string[]> = {
                  auto: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
                  gemini: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
                  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
                  openrouter: ['meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-3-27b-it:free'],
                  openai: ['gpt-4o-mini', 'gpt-4.1-mini'],
                  anthropic: ['claude-3-5-haiku-latest', 'claude-sonnet-4-0'],
                  ollama: ['llama3.2', 'qwen2.5'],
                };
                const matchedProvider =
                  provider === 'auto'
                    ? providers.find((p) => p.id === 'gemini')
                    : providers.find((p) => p.id === provider);
                const modelOptions =
                  matchedProvider?.models && matchedProvider.models.length > 0
                    ? matchedProvider.models
                    : fallbackModelsByProv[provider] || fallbackModelsByProv.auto;
                const safeValue = modelOptions.includes(model) ? model : 'auto';
                return (
                  <select
                    id="modelSelect"
                    aria-label="AI Model"
                    value={safeValue}
                    onChange={(e) => onModelChange(e.target.value)}
                    className="min-h-[40px] max-w-[140px] sm:max-w-[190px] px-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <option value="auto">
                      {lang === 'ur'
                        ? 'ماڈل: آٹو'
                        : lang === 'ar'
                          ? 'النموذج: تلقائي'
                          : 'Model: Auto'}
                    </option>
                    {modelOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                );
              })()}
            </div>

            {isGenerating ? (
              <button
                type="button"
                id="actionBtn"
                aria-label="Stop"
                onClick={onStop}
                className="min-h-[40px] px-3.5 rounded-[10px] bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                <Square className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'ur' ? 'روکیں' : lang === 'ar' ? 'إيقاف' : 'Stop'}</span>
              </button>
            ) : (
              <button
                type="button"
                id="actionBtn"
                aria-label="Send"
                disabled={!canSend}
                onClick={onSubmit}
                className="min-h-[40px] px-3.5 rounded-[10px] bg-[var(--accent)] hover:opacity-95 disabled:opacity-40 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'ur' ? 'بھیجیں' : lang === 'ar' ? 'إرسال' : 'Send'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
