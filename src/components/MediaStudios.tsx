import React, { useRef, useState } from 'react';
import { Download, Mic, Phone, Square, Upload, Volume2 } from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang, SectionId } from '../types/nexora';
import { ImageStudio } from './studios/ImageStudio';
import { VideoStudio } from './studios/VideoStudio';
import { VoiceConversation } from './VoiceConversation';
import { ConfirmModal } from './ConfirmModal';

interface MediaStudiosProps {
  section: Extract<SectionId, 'voice' | 'image' | 'video'>;
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

export const MediaStudios: React.FC<MediaStudiosProps> = ({
  section,
  lang,
  t,
  authToken,
  onSaveOutput,
  onUsageChange,
}) => {
  // Voice Studio state
  const [voiceTab, setVoiceTab] = useState<'call' | 'studio'>('call');
  const [ttsText, setTtsText] = useState('');
  const [ttsVoice, setTtsVoice] = useState('Kore');
  const [ttsStyle, setTtsStyle] = useState('');
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsLoading, setTtsLoading] = useState(false);

  const [recording, setRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [transcribeLoading, setTranscribeLoading] = useState(false);
  const [confirmClearTranscript, setConfirmClearTranscript] = useState(false);
  const [browserSpeaking, ¶»§q«^