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
  const [browserSpeaking, setBrowserSpeaking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  if (section === 'image') {
    return (
      <ImageStudio
        lang={lang}
        t={t}
        authToken={authToken}
        onSaveOutput={onSaveOutput}
        onUsageChange={onUsageChange}
      />
    );
  }

  if (section === 'video') {
    return (
      <VideoStudio
        lang={lang}
        t={t}
        authToken={authToken}
        onSaveOutput={onSaveOutput}
        onUsageChange={onUsageChange}
      />
    );
  }

  // Voice Studio handlers
  const handleGenerateTts = async () => {
    if (!ttsText.trim()) return;
    setTtsLoading(true);
    setErrorMsg('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/voice/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: ttsText, voice: ttsVoice, style: ttsStyle }),
      });
      const data = (await resp.json()) as { audioBase64?: string; error?: string };
      if (!resp.ok || !data.audioBase64) throw new Error(data.error || 'TTS failed');
      setTtsAudioUrl(`data:audio/wav;base64,${data.audioBase64}`);
      onUsageChange();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TTS error';
      setErrorMsg(`${msg} You can still use "Speak via Browser Voice" below.`);
    } finally {
      setTtsLoading(false);
    }
  };

  const handleBrowserSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setErrorMsg('Browser speech synthesis is unavailable on this device.');
      return;
    }
    if (browserSpeaking) {
      window.speechSynthesis.cancel();
      setBrowserSpeaking(false);
      return;
    }
    if (!ttsText.trim()) return;
    setErrorMsg('');
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(ttsText);
    utter.lang = lang === 'ur' ? 'ur-PK' : lang === 'ar' ? 'ar-SA' : 'en-US';
    utter.onend = () => setBrowserSpeaking(false);
    utter.onerror = () => setBrowserSpeaking(false);
    setBrowserSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const transcribeBlob = async (blob: Blob) => {
    setTranscribeLoading(true);
    setErrorMsg('');
    try {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(blob);
      });
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const resp = await fetch('/api/voice/transcribe', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          audioBase64: dataUrl,
          mimeType: blob.type || 'audio/webm',
          lang,
        }),
      });
      const data = (await resp.json()) as { text?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Transcription failed');
      setTranscript(data.text || '');
      onUsageChange();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transcription error');
    } finally {
      setTranscribeLoading(false);
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      mediaRecRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      audioChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        void transcribeBlob(blob);
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setErrorMsg('Microphone access was denied or unavailable.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation between Real-Time Voice Call & Classic Audio File Studio */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2">
        <button
          type="button"
          onClick={() => setVoiceTab('call')}
          className={`min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors ${
            voiceTab === 'call'
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Phone className="w-4 h-4" />
          <span>Live Voice Call & Dictation</span>
        </button>
        <button
          type="button"
          onClick={() => setVoiceTab('studio')}
          className={`min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors ${
            voiceTab === 'studio'
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Volume2 className="w-4 h-4" />
          <span>TTS & Audio File Studio</span>
        </button>
      </div>

      {voiceTab === 'call' ? (
        <VoiceConversation
          lang={lang}
          t={t}
          authToken={authToken}
          onSaveOutput={onSaveOutput}
          onUsageChange={onUsageChange}
        />
      ) : (
        <div className="space-y-6">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* TTS */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Neural Text-to-Speech
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <select
                  aria-label="Voice speaker"
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value)}
                  className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                >
                  {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={ttsStyle}
                  onChange={(e) => setTtsStyle(e.target.value)}
                  placeholder="Optional style (e.g. calm narrator)"
                  className="min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <textarea
                rows={5}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                placeholder="Enter English, Urdu, or Arabic text to synthesize into WAV audio..."
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={() => void handleGenerateTts()}
                  disabled={ttsLoading || !ttsText.trim()}
                  className="flex-1 min-h-[44px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
                >
                  <Volume2 className="w-4 h-4" />
                  <span>{ttsLoading ? t.common.loading : 'Generate Speech (WAV)'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleBrowserSpeak}
                  disabled={!ttsText.trim() && !browserSpeaking}
                  className={`min-h-[44px] px-4 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 ${
                    browserSpeaking
                      ? 'bg-amber-600 border-amber-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40'
                  }`}
                >
                  <Volume2 className="w-4 h-4" />
                  <span>{browserSpeaking ? 'Stop Browser Voice' : 'Speak via Browser Voice'}</span>
                </button>
              </div>
              {ttsAudioUrl && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <audio controls src={ttsAudioUrl} className="w-full" />
                  <a
                    href={ttsAudioUrl}
                    download={`nexora-speech-${Date.now()}.wav`}
                    className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download WAV</span>
                  </a>
                </div>
              )}
            </div>

            {/* Transcription */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Audio File Transcription
              </h2>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void toggleRecording()}
                  className={`min-h-[44px] px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 ${
                    recording
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  }`}
                >
                  {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{recording ? 'Stop & Transcribe' : 'Record Microphone'}</span>
                </button>

                <label className="min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>Upload Audio</span>
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void transcribeBlob(f);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                rows={7}
                value={transcribeLoading ? t.common.loading : transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder="Transcribed speech will appear here (editable)..."
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              {transcript && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onSaveOutput('Voice Transcript', transcript, 'voice')}
                    className="min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t.common.saveFile}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearTranscript(true)}
                    className="min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t.common.clear}
                  </button>
                </div>
              )}
            </div>
          </div>
          <ConfirmModal
            open={confirmClearTranscript}
            title={t.common.confirmDelete}
            message="Clear the transcribed speech text from this editor?"
            confirmLabel={t.common.clear}
            cancelLabel={t.common.cancel}
            onConfirm={() => {
              setTranscript('');
              setConfirmClearTranscript(false);
            }}
            onCancel={() => setConfirmClearTranscript(false)}
          />
        </div>
      )}
    </div>
  );
};
