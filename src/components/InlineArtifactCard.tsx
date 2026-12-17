import React, { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, Loader2 } from 'lucide-react';
import JSZip from 'jszip';
import type { ChatArtifact, Lang } from '../types/nexora';
import { apiFetch } from '../utils/api';
import { compileBuilderPreviewHtml } from '../utils/builderRuntime';

interface InlineArtifactCardProps {
  artifact: ChatArtifact;
  lang: Lang;
  authToken: string | null;
  onUpdateArtifact: (next: ChatArtifact) => void;
  onOpenInBuilder?: (artifact: ChatArtifact) => void;
}

let cachedReactRuntime: string | null = null;

export const InlineArtifactCard: React.FC<InlineArtifactCardProps> = ({
  artifact,
  lang,
  authToken,
  onUpdateArtifact,
  onOpenInBuilder,
}) => {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [selectedFilePath, setSelectedFilePath] = useState<string>(
    artifact.files?.[0]?.path || 'index.html'
  );
  const [reactRuntime, setReactRuntime] = useState<string>(cachedReactRuntime || '');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    if (artifact.files && artifact.files.length > 0 && !artifact.files.some((f) => f.path === selectedFilePath)) {
      setSelectedFilePath(artifact.files[0].path);
    }
  }, [artifact.files, selectedFilePath]);

  useEffect(() => {
    if (artifact.framework !== 'react-ts' || reactRuntime) return;
    let active = true;
    fetch('/api/builder/vendor/react-runtime.js')
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (txt) {
          cachedReactRuntime = txt;
          if (active) setReactRuntime(txt);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [artifact.framework, reactRuntime]);

  // Poll async video jobs automatically inside the chat card
  useEffect(() => {
    if (
      artifact.kind !== 'video' ||
      artifact.videoStatus !== 'processing' ||
      !artifact.videoProvider ||
      !artifact.videoJobId
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const resp = await apiFetch(
          `/api/studio/video/status/${encodeURIComponent(artifact.videoProvider!)}/${encodeURIComponent(artifact.videoJobId!)}`,
          {},
          authToken
        );
        const data = (await resp.json()) as {
          status?: string;
          videoDataUrl?: string;
          videoUrl?: string;
          error?: string;
        };
        if (cancelled) return;
        if (data.status === 'completed' && (data.videoDataUrl || data.videoUrl)) {
          onUpdateArtifact({
            ...artifact,
            videoStatus: 'completed',
            videoUrl: data.videoDataUrl || data.videoUrl,
          });
        } else if (data.status === 'failed') {
          onUpdateArtifact({
            ...artifact,
            videoStatus: 'failed',
            error: data.error || 'Video generation failed.',
          });
        } else {
          // Trigger re-poll
          onUpdateArtifact({ ...artifact });
        }
      } catch {
        // Retry next interval
      }
    }, 3500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [artifact, authToken, onUpdateArtifact]);

  const compiledHtml = useMemo(() => {
    if ((artifact.kind !== 'app' && artifact.kind !== 'website') || !artifact.files?.length) {
      return '';
    }
    const result = compileBuilderPreviewHtml({
      files: artifact.files,
      entryFile: artifact.entryFile || 'index.html',
      runId: 'chat_preview',
      reactBundleScript: reactRuntime,
    });
    return result.html;
  }, [artifact, reactRuntime]);

  const activeFile = useMemo(() => {
    return artifact.files?.find((f) => f.path === selectedFilePath) || artifact.files?.[0] || null;
  }, [artifact.files, selectedFilePath]);

  const handleDownloadZip = async () => {
    if (!artifact.files?.length) return;
    const zip = new JSZip();
    for (const f of artifact.files) {
      zip.file(f.path, f.content);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(artifact.projectName || 'nexora-project').toLowerCase().replace(/[^a-z0-9-_]+/g, '-')}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (artifact.kind === 'app' || artifact.kind === 'website') {
    const labelPreview = lang === 'ur' ? 'پریویو' : lang === 'ar' ? 'معاينة' : 'Preview';
    const labelCode = lang === 'ur' ? 'کوڈ' : lang === 'ar' ? 'الكود' : 'Code';
    const labelZip = lang === 'ur' ? 'ZIP ڈاؤن لوڈ' : lang === 'ar' ? 'تنزيل ZIP' : 'ZIP';

    return (
      <div className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/80">
          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[180px] sm:max-w-xs">
            {artifact.projectName || (artifact.kind === 'website' ? 'Website Preview' : 'App Preview')}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex rounded-lg bg-slate-200/80 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                  viewMode === 'preview'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{labelPreview}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('code')}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                  viewMode === 'code'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>{labelCode}</span>
              </button>
            </div>
            {onOpenInBuilder && artifact.files && artifact.files.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenInBuilder(artifact)}
                className="min-h-[34px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>
                  {lang === 'ur' ? 'بلڈر میں کھولیں' : lang === 'ar' ? 'فتح في المنشئ' : 'Open in Builder'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDownloadZip()}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{labelZip}</span>
            </button>
          </div>
        </div>

        {viewMode === 'preview' ? (
          <iframe
            title={artifact.projectName || 'Live Sandbox Preview'}
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={compiledHtml}
            className="w-full h-[360px] sm:h-[440px] bg-white border-0 block"
          />
        ) : (
          <div className="bg-slate-950 text-slate-100">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 overflow-x-auto">
              <div className="flex items-center gap-1.5">
                {(artifact.files || []).map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setSelectedFilePath(f.path)}
                    className={`min-h-[30px] px-2.5 rounded text-xs font-mono whitespace-nowrap ${
                      activeFile?.path === f.path
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {f.path}
                  </button>
                ))}
              </div>
              {activeFile && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard?.writeText(activeFile.content);
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1500);
                    } catch {
                      // Ignore clipboard restrictions
                    }
                  }}
                  className="min-h-[30px] px-2 rounded text-xs text-slate-300 hover:bg-slate-800 inline-flex items-center gap-1 shrink-0"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>
            <pre className="p-3 text-xs font-mono overflow-auto max-h-[360px] leading-relaxed" dir="ltr">
              <code>{activeFile?.content || ''}</code>
            </pre>
          </div>
        )}
      </div>
    );
  }

  if (artifact.kind === 'image') {
    if (artifact.imageDataUrl) {
      return (
        <div className="space-y-2">
          <img
            src={artifact.imageDataUrl}
            alt={artifact.prompt || 'Generated AI image'}
            referrerPolicy="no-referrer"
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 object-contain bg-slate-100 dark:bg-slate-800"
          />
          <a
            href={artifact.imageDataUrl}
            download={`nexora-image-${Date.now()}.png`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === 'ur' ? 'تصویر ڈاؤن لوڈ کریں' : 'Download Image'}</span>
          </a>
        </div>
      );
    }

    if (artifact.enhancedPrompt) {
      return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 space-y-2 text-xs sm:text-sm">
          <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
            {artifact.enhancedPrompt}
          </p>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(artifact.enhancedPrompt || '');
              setCopiedPrompt(true);
              setTimeout(() => setCopiedPrompt(false), 1500);
            }}
            className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
          >
            {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedPrompt ? 'Copied' : lang === 'ur' ? 'پرامپٹ کاپی کریں' : 'Copy Prompt'}</span>
          </button>
        </div>
      );
    }
  }

  if (artifact.kind === 'video') {
    if (artifact.videoUrl) {
      return (
        <div className="space-y-2">
          <video
            controls
            playsInline
            src={artifact.videoUrl}
            className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-700 bg-black"
          />
          <a
            href={artifact.videoUrl}
            download={`nexora-video-${Date.now()}.mp4`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === 'ur' ? 'ویڈیو ڈاؤن لوڈ کریں' : 'Download Video'}</span>
          </a>
        </div>
      );
    }

    if (artifact.videoStatus === 'processing') {
      return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 inline-flex items-center gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
          <span>{lang === 'ur' ? 'ویڈیو رینڈر ہو رہی ہے...' : 'Rendering AI video...'}</span>
        </div>
      );
    }

    if (artifact.videoStatus === 'failed' && artifact.error) {
      return (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
          {artifact.error}
        </div>
      );
    }

    if (artifact.enhancedPrompt) {
      return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 space-y-2 text-xs sm:text-sm">
          <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
            {artifact.enhancedPrompt}
          </p>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(artifact.enhancedPrompt || '');
              setCopiedPrompt(true);
              setTimeout(() => setCopiedPrompt(false), 1500);
            }}
            className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
          >
            {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedPrompt ? 'Copied' : lang === 'ur' ? 'اسکرپٹ کاپی کریں' : 'Copy Storyboard'}</span>
          </button>
        </div>
      );
    }
  }

  return null;
};
