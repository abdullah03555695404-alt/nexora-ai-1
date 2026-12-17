import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  FileUp,
  RotateCcw,
  Save,
  Send,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang, ProviderSelectId, SectionId } from '../types/nexora';

interface StudioModulesProps {
  section: Extract<SectionId, 'research' | 'coding' | 'documents' | 'writing' | 'education' | 'business'>;
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  provider?: ProviderSelectId;
  model?: string;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export const StudioModules: React.FC<StudioModulesProps> = ({
  section,
  lang,
  t,
  authToken,
  provider = 'auto',
  model = 'auto',
  onSaveOutput,
  onUsageChange,
}) => {
  const [prompt, setPrompt] = useState('');
  const [contextText, setContextText] = useState('');
  const [codeLang, setCodeLang] = useState('TypeScript');
  const [action, setAction] = useState('generate');
  const [targetLang, setTargetLang] = useState<'en' | 'ur' | 'ar'>(lang);
  const [tone, setTone] = useState('professional');
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [eduMode, setEduMode] = useState<'explain' | 'quiz'>('explain');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [output, setOutput] = useState('');
  const [sources, setSources] = useState<Array<{ title: string; url: string; snippet?: string }>>([]);
  const [searchDegraded, setSearchDegraded] = useState(false);
  const [quiz, setQuiz] = useState<{ topic: string; questions: QuizQuestion[] } | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [usedProvider, setUsedProvider] = useState<string>('');
  const [failoverNote, setFailoverNote] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  const [businessFocus, setBusinessFocus] = useState('strategy');

  const handleDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');

    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
    const isOffice = lowerName.endsWith('.docx') || lowerName.endsWith('.xlsx');

    if (isOffice) {
      if (file.size > 8 * 1024 * 1024) {
        setErrorMsg('Document size must be under 8 MB.');
        e.target.value = '';
        return;
      }
      setLoading(true);
      try {
        const dataUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.readAsDataURL(file);
        });
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const resp = await fetch('/api/documents/parse', {
          method: 'POST',
          headers,
          body: JSON.stringify({ fileBase64: dataUrl, fileName: file.name }),
        });
        const data = (await resp.json()) as { text?: string; error?: string };
        if (!resp.ok) throw new Error(data.error || 'Unable to parse document.');
        setContextText(data.text || '');
        if (!data.text) {
          setErrorMsg('No readable text found in document.');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to parse DOCX/XLSX file.');
      } finally {
        setLoading(false);
      }
    } else if (file.type.startsWith('image/') || isPdf) {
      if (file.size > 8 * 1024 * 1024) {
        setErrorMsg('File size must be under 8 MB for Vision/PDF extraction.');
        e.target.value = '';
        return;
      }
      setLoading(true);
      try {
        const dataUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.readAsDataURL(file);
        });
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const resp = await fetch('/api/ai/vision', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            imageBase64: dataUrl,
            mimeType: isPdf ? 'application/pdf' : file.type,
            mode: 'ocr',
            lang,
          }),
        });
        const data = (await resp.json()) as { text?: string; error?: string; latencyMs?: number };
        if (!resp.ok) throw new Error(data.error || 'Vision/PDF extraction failed.');
        setContextText(data.text || '');
        setOutput(data.text || '');
        setLatencyMs(data.latencyMs ?? null);
        onUsageChange();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to extract document text.');
      } finally {
        setLoading(false);
      }
    } else {
      const text = await file.text();
      setContextText(text.slice(0, 60000));
    }
    e.target.value = '';
  };

  const runModule = async () => {
    if (!prompt.trim() && !contextText.trim()) return;
    setLoading(true);
    setErrorMsg('');
    setSources([]);
    setSearchDegraded(false);
    setQuiz(null);
    setQuizAnswers({});
    setUsedProvider('');
    setFailoverNote('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const apiModule = section === 'documents' ? 'document' : section;
      const resolvedAction =
        section === 'education'
          ? eduMode
          : section === 'business'
            ? businessFocus
            : section === 'coding'
              ? action
              : section === 'writing'
                ? action === 'generate'
                  ? 'translate-rewrite'
                  : action
                : action;

      const resp = await fetch('/api/ai/module', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          module: apiModule,
          prompt,
          contextText,
          codeLanguage: codeLang,
          languageTarget: targetLang,
          tone,
          action: resolvedAction,
          useWebSearch,
          provider,
          model: model && model !== 'auto' ? model : undefined,
          lang,
        }),
      });

      const data = (await resp.json()) as {
        text?: string;
        sources?: Array<{ title: string; url: string; snippet?: string }>;
        searchDegraded?: boolean;
        quiz?: { topic: string; questions: QuizQuestion[] };
        latencyMs?: number;
        provider?: string;
        failoverUsed?: boolean;
        failoverFrom?: string;
        error?: string;
      };

      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

      if (data.quiz) {
        setQuiz(data.quiz);
        setOutput(JSON.stringify(data.quiz, null, 2));
      } else {
        setOutput(data.text || '');
      }
      setSources(data.sources || []);
      setSearchDegraded(Boolean(data.searchDegraded));
      setLatencyMs(data.latencyMs ?? null);
      setUsedProvider(data.provider || '');
      setFailoverNote(
        data.failoverUsed && data.failoverFrom
          ? `Switched from ${data.failoverFrom} to ${data.provider || 'backup'}`
          : ''
      );
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Module request failed.');
    } finally {
      setLoading(false);
    }
  };

  const ui = {
    webSearch:
      lang === 'ur'
        ? 'گوگل سرچ گراؤنڈنگ فعال کریں (ویکیپیڈیا بیک اپ کے ساتھ)'
        : lang === 'ar'
          ? 'تفعيل بحث جوجل المرجعي (مع نسخ ويكيبيديا الاحتياطي)'
          : 'Enable Google Search grounding (with Wikipedia backup)',
    codeGenerate: lang === 'ur' ? 'کوڈ بنائیں' : lang === 'ar' ? 'إنشاء الكود' : 'Generate Code',
    codeDebug: lang === 'ur' ? 'ڈیبگ و مرمت' : lang === 'ar' ? 'تصحيح الأخطاء' : 'Debug & Fix',
    codeRefactor: lang === 'ur' ? 'بہتر بنائیں' : lang === 'ar' ? 'تحسين الكود' : 'Refactor & Optimize',
    codeExplain: lang === 'ur' ? 'وضاحت کریں' : lang === 'ar' ? 'شرح الكود' : 'Explain Line by Line',
    tonePro: lang === 'ur' ? 'پیشہ ورانہ' : lang === 'ar' ? 'احترافي' : 'Professional',
    toneConcise: lang === 'ur' ? 'مختصر' : lang === 'ar' ? 'موجز' : 'Concise',
    toneAcademic: lang === 'ur' ? 'علمی / تعلیمی' : lang === 'ar' ? 'أكاديمي' : 'Academic',
    toneFriendly: lang === 'ur' ? 'دوستانہ' : lang === 'ar' ? 'ودود' : 'Friendly',
    tutorExplain: lang === 'ur' ? 'ٹیوٹر وضاحت' : lang === 'ar' ? 'شرح المعلم' : 'Tutor Explanation',
    tutorQuiz: lang === 'ur' ? 'انٹرایکٹو کوئز' : lang === 'ar' ? 'اختبار تفاعلي' : 'Interactive Quiz',
    bizStrategy:
      lang === 'ur' ? 'کاروباری منصوبہ و حکمتِ عملی' : lang === 'ar' ? 'خطة العمل والاستراتيجية' : 'Business Plan & Strategy',
    bizSwot: lang === 'ur' ? 'SWOT اور مارکیٹ تجزیہ' : lang === 'ar' ? 'تحليل SWOT والسوق' : 'SWOT & Market Analysis',
    bizProposal:
      lang === 'ur' ? 'ایگزیکٹو تجویز / ای میل' : lang === 'ar' ? 'عرض تنفيذي / بريد' : 'Executive Proposal / Email',
    bizKpi: lang === 'ur' ? 'آپریشنز اور KPI روڈ میپ' : lang === 'ar' ? 'خريطة العمليات و KPI' : 'Operations & KPI Roadmap',
    uploadDoc:
      lang === 'ur'
        ? '.pdf / .docx / .xlsx / .csv / .txt یا تصویر اپ لوڈ کریں'
        : lang === 'ar'
          ? 'ارفع .pdf / .docx / .xlsx / .csv / .txt أو صورة'
          : 'Upload .pdf / .docx / .xlsx / .csv / .txt or Image',
    contextPlaceholder:
      section === 'coding'
        ? lang === 'ur'
          ? 'اختیاری: موجودہ کوڈ یہاں پیسٹ کریں...'
          : lang === 'ar'
            ? 'اختياري: الصق الكود الحالي هنا...'
            : 'Optional: paste existing code here...'
        : section === 'documents'
          ? lang === 'ur'
            ? 'دستاویز کا متن پیسٹ کریں یا اوپر PDF/فائل/تصویر اپ لوڈ کریں...'
            : lang === 'ar'
              ? 'الصق نص المستند أو ارفع ملف PDF أو صورة أعلاه...'
              : 'Paste document text or upload a PDF/file/image above...'
          : section === 'business'
            ? lang === 'ur'
              ? 'اختیاری: کمپنی کا پس منظر، بجٹ یا تفصیل...'
              : lang === 'ar'
                ? 'اختياري: معلومات الشركة أو الميزانية...'
                : 'Optional: company context, budget, or brief...'
            : lang === 'ur'
              ? 'ترجمہ یا دوبارہ لکھنے کے لیے اصل متن پیسٹ کریں...'
              : lang === 'ar'
                ? 'الصق النص المصدر للترجمة أو إعادة الصياغة...'
                : 'Paste source text to translate or rewrite...',
    promptPlaceholder:
      section === 'research'
        ? lang === 'ur'
          ? 'موضوع یا تحقیقی سوال لکھیں...'
          : lang === 'ar'
            ? 'اكتب موضوع البحث أو السؤال...'
            : 'Topic or research question...'
        : section === 'education'
          ? lang === 'ur'
            ? 'موضوع یا تصور جو آپ سیکھنا چاہتے ہیں...'
            : lang === 'ar'
              ? 'الموضوع أو المفهوم الذي تريد تعلمه...'
              : 'Topic or concept you want to learn or test...'
          : section === 'business'
            ? lang === 'ur'
              ? 'اپنے کاروباری ہدف یا فیصلے کی تفصیل لکھیں...'
              : lang === 'ar'
                ? 'صف هدف عملك أو القرار المطلوب...'
                : 'Describe your business goal, market, or decision...'
            : lang === 'ur'
              ? 'ہدایات یا پرامپٹ لکھیں...'
              : lang === 'ar'
                ? 'اكتب التعليمات أو المطلب...'
                : 'Instructions or prompt...',
    outputTitle: lang === 'ur' ? 'نتیجہ' : lang === 'ar' ? 'النتيجة' : 'Output',
    searchFallbackNote:
      lang === 'ur'
        ? 'گوگل سرچ گراؤنڈنگ کوٹا فی الحال محدود ہے؛ اس لیے مفت ویکیپیڈیا حوالہ جات کے ساتھ AI خلاصہ دکھایا جا رہا ہے۔'
        : lang === 'ar'
          ? 'حصة بحث جوجل مستنفدة حاليًا؛ يتم عرض التحليل مع مراجع ويكيبيديا المجانية.'
          : 'Google Search grounding quota is currently exhausted on this key; showing AI synthesis with free Wikipedia references instead.',
    emptyOutput:
      lang === 'ur'
        ? 'نتائج دیکھنے کے لیے پرامپٹ بھیجیں یا دستاویز اپ لوڈ کریں۔'
        : lang === 'ar'
          ? 'أرسل طلبًا أو ارفع مستندًا لعرض النتائج هنا.'
          : 'Submit a prompt or upload a document to view results here.',
    verifiedRefs:
      lang === 'ur' ? 'مستند حوالہ جات' : lang === 'ar' ? 'المراجع الموثقة' : 'Verified References',
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left control panel */}
      <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.nav[section]}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t.descriptions[section]}
          </p>
        </div>

        {section === 'research' && (
          <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={useWebSearch}
              onChange={(e) => setUseWebSearch(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            <span>{ui.webSearch}</span>
          </label>
        )}

        {section === 'coding' && (
          <div className="grid grid-cols-2 gap-3">
            <select
              aria-label="Programming language"
              value={codeLang}
              onChange={(e) => setCodeLang(e.target.value)}
              className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              {['TypeScript', 'JavaScript', 'Python', 'HTML/CSS', 'SQL', 'Go', 'Rust'].map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            <select
              aria-label="Coding task"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="generate">{ui.codeGenerate}</option>
              <option value="debug">{ui.codeDebug}</option>
              <option value="refactor">{ui.codeRefactor}</option>
              <option value="explain">{ui.codeExplain}</option>
            </select>
          </div>
        )}

        {section === 'writing' && (
          <div className="grid grid-cols-2 gap-3">
            <select
              aria-label="Target language"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value as 'en' | 'ur' | 'ar')}
              className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="ur">Urdu (اردو)</option>
              <option value="en">English</option>
              <option value="ar">Arabic (العربية)</option>
            </select>
            <select
              aria-label="Writing tone"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="professional">{ui.tonePro}</option>
              <option value="concise">{ui.toneConcise}</option>
              <option value="academic">{ui.toneAcademic}</option>
              <option value="friendly">{ui.toneFriendly}</option>
            </select>
          </div>
        )}

        {section === 'education' && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setEduMode('explain')}
              className={`flex-1 min-h-[38px] text-xs font-medium rounded-md transition-colors ${
                eduMode === 'explain'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {ui.tutorExplain}
            </button>
            <button
              type="button"
              onClick={() => setEduMode('quiz')}
              className={`flex-1 min-h-[38px] text-xs font-medium rounded-md transition-colors ${
                eduMode === 'quiz'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {ui.tutorQuiz}
            </button>
          </div>
        )}

        {section === 'business' && (
          <select
            aria-label="Business focus"
            value={businessFocus}
            onChange={(e) => setBusinessFocus(e.target.value)}
            className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          >
            <option value="strategy">{ui.bizStrategy}</option>
            <option value="swot">{ui.bizSwot}</option>
            <option value="proposal">{ui.bizProposal}</option>
            <option value="kpi">{ui.bizKpi}</option>
          </select>
        )}

        {section === 'documents' && (
          <div className="space-y-2">
            <label className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-sm font-medium cursor-pointer">
              <FileUp className="w-4 h-4 text-blue-600 shrink-0" />
              <span>{ui.uploadDoc}</span>
              <input
                type="file"
                accept=".txt,.md,.csv,.json,.pdf,.docx,.xlsx,image/*"
                onChange={handleDocumentUpload}
                className="hidden"
              />
            </label>
          </div>
        )}

        {(section === 'documents' || section === 'coding' || section === 'writing' || section === 'business') && (
          <textarea
            rows={5}
            dir="auto"
            value={contextText}
            onChange={(e) => setContextText(e.target.value)}
            placeholder={ui.contextPlaceholder}
            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
          />
        )}

        <textarea
          rows={3}
          dir="auto"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={ui.promptPlaceholder}
          className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
        />

        {errorMsg && (
          <div dir="auto" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runModule()}
            disabled={loading || (!prompt.trim() && !contextText.trim())}
            className="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
          >
            <Send className="w-4 h-4" />
            <span>{loading ? t.common.loading : t.common.send}</span>
          </button>
          <button
            type="button"
            disabled={loading || (!prompt && !contextText && !output && !errorMsg)}
            onClick={() => {
              setPrompt('');
              setContextText('');
              setOutput('');
              setSources([]);
              setSearchDegraded(false);
              setQuiz(null);
              setQuizAnswers({});
              setLatencyMs(null);
              setErrorMsg('');
            }}
            className="min-h-[44px] px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t.common.clear}</span>
          </button>
        </div>
      </div>

      {/* Right output panel */}
      <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-800 dark:text-slate-200">{ui.outputTitle}</span>
            {usedProvider && (
              <>
                <span aria-hidden="true">·</span>
                <span className="uppercase font-medium">{usedProvider}</span>
              </>
            )}
            {latencyMs !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{latencyMs}ms</span>
              </>
            )}
            {failoverNote && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-600 dark:text-amber-400">{failoverNote}</span>
              </>
            )}
          </div>

          {output && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(output);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? t.common.copied : t.common.copy}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveOutput(`${t.nav[section]} — ${prompt.slice(0, 32) || 'Result'}`, output, section);
                  setSaved(true);
                  setTimeout(() => setSaved(false), 1500);
                }}
                className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saved ? t.common.saved : t.common.saveFile}</span>
              </button>
            </div>
          )}
        </div>

        {searchDegraded && (
          <div dir="auto" className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
            {ui.searchFallbackNote}
          </div>
        )}

        {quiz ? (
          <div className="space-y-4">
            <h3 dir="auto" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {quiz.topic || ui.tutorQuiz}
            </h3>
            {quiz.questions.map((q, qIdx) => {
              const picked = quizAnswers[qIdx];
              return (
                <div
                  key={qIdx}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5"
                >
                  <p dir="auto" className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {qIdx + 1}. {q.question}
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {(Array.isArray(q.options) ? q.options : []).map((opt, oIdx) => {
                      const isPicked = picked === oIdx;
                      const isCorrect = q.correctIndex === oIdx;
                      const showFeedback = picked !== undefined;
                      return (
                        <button
                          key={oIdx}
                          type="button"
                          dir="auto"
                          onClick={() =>
                            setQuizAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))
                          }
                          className={`text-start px-3 py-2 rounded-lg border text-sm transition-colors ${
                            showFeedback && isCorrect
                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                              : showFeedback && isPicked && !isCorrect
                                ? 'border-red-500 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                  {picked !== undefined && (
                    <p dir="auto" className="text-xs text-slate-600 dark:text-slate-400">
                      {q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div dir="auto" className="flex-1 min-h-[280px] overflow-y-auto text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
            {output || (
              <span className="text-slate-400 dark:text-slate-500">
                {ui.emptyOutput}
              </span>
            )}
          </div>
        )}

        {sources.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
            <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {ui.verifiedRefs}
            </h4>
            <div className="space-y-1.5">
              {sources
                .filter((src) => /^https?:\/\//i.test(src.url))
                .map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-xs text-blue-600 dark:text-blue-400 hover:underline truncate"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{src.title || src.url}</span>
                  </a>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
