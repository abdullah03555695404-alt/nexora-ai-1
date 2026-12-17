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
    fetch('/api/b¶»§q«^