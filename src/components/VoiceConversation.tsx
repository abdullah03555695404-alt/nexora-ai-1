import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Hand,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Radio,
  Save,
  Send,
  Square,
  Trash2,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { TranslationPack } from '../i18n/translations';
import type { Lang } from '../types/nexora';
import { apiFetch } from '../utils/api';
import { ConfirmModal } from './ConfirmModal';

interface VoiceConversationProps {
  lang: Lang;
  t: TranslationPack;
  authToken: string | null;
  onSaveOutput: (title: string, content: string, source: string) => void;
  onUsageChange: () => void;
}

type CallEngine = 'vad' | 'live';
type CallState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'user_speaking'
  | 'processing'
  | 'ai_speaking'
  | 'muted'
  | 'ended';

interface CallTurn {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  audioEngine?: string;
  createdAt: number;
}

const CALL_VOICES = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'];

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function downsampleTo16kPcm(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / 16000;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const idx = Math.min(input.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, input[idx]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export const VoiceConversation: React.FC<VoiceConversationProps> = ({
  lang,
  t,
  authToken,
  onSaveOutput,
  onUsageChange,
}) => {
  const [engine, setEngine] = useState<CallEngine>('vad');
  const [callState, setCallState] = useState<CallState>('idle');
  const [voice, setVoice] = useState<string>('Zephyr');
  const [callLang, setCallLang] = useState<Lang>(lang);
  const [preferNeuralTts, setPreferNeuralTts] = useState<boolean>(true);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    action: () => void;
  } | null>(null);
  const [muted, setMuted] = useState<boolean>(false);
  const [speakerMuted, setSpeakerMuted] = useState<boolean>(false);
  const [vadSensitivity, setVadSensitivity] = useState<number>(35); // lower slider = stricter, higher = more sensitive
  const [micLevel, setMicLevel] = useState<number>(0);
  const [turns, setTurns] = useState<CallTurn[]>([]);
  const [liveDraftText, setLiveDraftText] = useState<string>('');
  const [manualCallText, setManualCallText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<string>('');
  const [cameraOn, setCameraOn] = useState<boolean>(false);

  // Editable Dictation Bar state
  const [dictating, setDictating] = useState<boolean>(false);
  const [dictationMode, setDictationMode] = useState<'idle' | 'speech-rec' | 'recorder-fallback'>('idle');
  const [dictatedText, setDictatedText] = useState<string>('');
  const [dictationInterim, setDictationInterim] = useState<string>('');
  const [dictationBusy, setDictationBusy] = useState<boolean>(false);
  const [copiedDictation, setCopiedDictation] = useState<boolean>(false);
  const [savedCallLog, setSavedCallLog] = useState<boolean>(false);

  // Refs for cleanup and real-time loops
  const callStateRef = useRef<CallState>('idle');
  const mutedRef = useRef<boolean>(false);
  const speakerMutedRef = useRef<boolean>(false);
  const vadThresholdRef = useRef<number>(0.025);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const vadRecorderRef = useRef<MediaRecorder | null>(null);
  const vadChunksRef = useRef<Blob[]>([]);
  const speechStartedAtRef = useRef<number>(0);
  const lastVoiceAtRef = useRef<number>(0);
  const discardSegmentRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const currentAudioElRef = useRef<HTMLAudioElement | null>(null);
  const synthTimerRef = useRef<number | null>(null);
  const bargeInFramesRef = useRef<number>(0);

  // Live WebSocket + Camera Video refs
  const wsRef = useRef<WebSocket | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const livePlaybackCtxRef = useRef<AudioContext | null>(null);
  const liveNextPlayTimeRef = useRef<number>(0);
  const liveActiveSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const liveOutBufferRef = useRef<string>('');
  const liveInBufferRef = useRef<string>('');
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoTimerRef = useRef<number | null>(null);

  // Dictation refs
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const dictMediaRecRef = useRef<MediaRecorder | null>(null);
  const dictStreamRef = useRef<MediaStream | null>(null);
  const dictChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    setCallLang(lang);
  }, [lang]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
    if (currentAudioElRef.current) {
      currentAudioElRef.current.muted = speakerMuted;
    }
    if (speakerMuted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [speakerMuted]);

  useEffect(() => {
    // Map sensitivity 10..90 -> RMS threshold 0.06..0.008
    const clamped = Math.max(10, Math.min(90, vadSensitivity));
    vadThresholdRef.current = 0.068 - (clamped / 100) * 0.06;
  }, [vadSensitivity]);

  const setCallStateSync = useCallback((next: CallState) => {
    callStateRef.current = next;
    setCallState(next);
  }, []);

  const appendTurn = useCallback((role: CallTurn['role'], text: string, audioEngine?: string) => {
    if (!text.trim()) return;
    setTurns((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        role,
        text: text.trim(),
        audioEngine,
        createdAt: Date.now(),
      },
    ]);
  }, []);

  const stopAiSpeech = useCallback(() => {
    if (synthTimerRef.current !== null) {
      window.clearTimeout(synthTimerRef.current);
      synthTimerRef.current = null;
    }
    if (currentAudioElRef.current) {
      currentAudioElRef.current.pause();
      currentAudioElRef.current.src = '';
      currentAudioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    // Stop any queued Live WebSocket audio buffers
    for (const src of liveActiveSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore
      }
    }
    liveActiveSourcesRef.current = [];
    if (livePlaybackCtxRef.current) {
      liveNextPlayTimeRef.current = livePlaybackCtxRef.current.currentTime;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
      } catch {
        // Ignore
      }
    }
    if (callStateRef.current === 'ai_speaking' || callStateRef.current === 'processing') {
      setCallStateSync(mutedRef.current ? 'muted' : 'listening');
    }
  }, [setCallStateSync]);

  const stopCamera = useCallback(() => {
    if (videoTimerRef.current !== null) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((tr) => tr.stop());
      videoStreamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
    }
    setCameraOn(false);
  }, []);

  const endCall = useCallback(() => {
    stopAiSpeech();
    stopCamera();
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (vadRecorderRef.current && vadRecorderRef.current.state !== 'inactive') {
      discardSegmentRef.current = true;
      try {
        vadRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    vadRecorderRef.current = null;
    vadChunksRef.current = [];

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'close' }));
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (livePlaybackCtxRef.current) {
      void livePlaybackCtxRef.current.close().catch(() => {});
      livePlaybackCtxRef.current = null;
    }
    analyserRef.current = null;
    setMicLevel(0);
    setLiveDraftText('');
    setCallStateSync('ended');
  }, [setCallStateSync, stopAiSpeech, stopCamera]);

  useEffect(() => {
    return () => {
      endCall();
      speechRecRef.current?.stop();
      if (dictMediaRecRef.current && dictMediaRecRef.current.state !== 'inactive') {
        try {
          dictMediaRecRef.current.stop();
        } catch {
          // Ignore
        }
      }
      dictStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, [endCall]);

  const speakWithBrowserVoice = useCallback(
    (text: string): Promise<string> => {
      return new Promise((resolve) => {
        if (speakerMutedRef.current || typeof window === 'undefined' || !('speechSynthesis' in window)) {
          resolve('Text Only (Speaker Muted)');
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const voices = window.speechSynthesis.getVoices();
          const targetPrefix = callLang === 'ur' ? 'ur' : callLang === 'ar' ? 'ar' : 'en';
          const matchedVoice =
            voices.find((v) => v.lang.toLowerCase().startsWith(targetPrefix)) ||
            voices.find((v) => v.default) ||
            voices[0];

          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = callLang === 'ur' ? 'ur-PK' : callLang === 'ar' ? 'ar-SA' : 'en-US';
          if (matchedVoice) utter.voice = matchedVoice;
          utter.rate = 1.02;

          let settled = false;
          const finish = (label: string) => {
            if (settled) return;
            settled = true;
            if (synthTimerRef.current !== null) {
              window.clearTimeout(synthTimerRef.current);
              synthTimerRef.current = null;
            }
            resolve(label);
          };

          utter.onend = () =>
            finish(matchedVoice ? `Browser Voice (${matchedVoice.lang})` : 'Browser Speech');
          utter.onerror = () => finish('Text Reply (Browser Voice Unavailable)');

          // Safety timeout in case a headless/container OS has zero audio sinks and never fires onend
          const estimatedMs = Math.min(18000, Math.max(2500, text.split(/\s+/).length * 460));
          synthTimerRef.current = window.setTimeout(() => {
            try {
              window.speechSynthesis.cancel();
            } catch {
              // Ignore
            }
            finish(
              voices.length === 0
                ? 'Text Reply (No OS Speech Voice Installed)'
                : `Browser Voice (${matchedVoice?.lang || utter.lang})`
            );
          }, estimatedMs);

          window.speechSynthesis.speak(utter);
        } catch {
          resolve('Text Reply');
        }
      });
    },
    [callLang]
  );

  const playReplyAudio = useCallback(
    async (replyText: string, audioBase64?: string | null, fallbackReason?: string) => {
      if (callStateRef.current === 'ended' || callStateRef.current === 'idle') return;
      setCallStateSync('ai_speaking');

      if (audioBase64 && !speakerMutedRef.current) {
        try {
          const audio = new Audio(`data:audio/wav;base64,${audioBase64}`);
          audio.muted = speakerMutedRef.current;
          currentAudioElRef.current = audio;
          await new Promise<void>((resolve, reject) => {
            audio.onended = () => resolve();
            audio.onerror = () => reject(new Error('Audio playback failed'));
            audio.play().catch(reject);
          });
          currentAudioElRef.current = null;
          if (callStateRef.current === 'ai_speaking') {
            setCallStateSync(mutedRef.current ? 'muted' : 'listening');
          }
          return;
        } catch {
          currentAudioElRef.current = null;
          // Fall back cleanly to browser voice
        }
      }

      if (fallbackReason) {
        setStatusNotice(fallbackReason);
      }
      await speakWithBrowserVoice(replyText);
      if (callStateRef.current === 'ai_speaking') {
        setCallStateSync(mutedRef.current ? 'muted' : 'listening');
      }
    },
    [setCallStateSync, speakWithBrowserVoice]
  );

  const sendVadUtterance = useCallback(
    async (payload: { audioBlob?: Blob; transcriptText?: string }) => {
      if (callStateRef.current === 'ended' || callStateRef.current === 'idle') return;
      stopAiSpeech();
      setCallStateSync('processing');
      setErrorMsg('');

      const ctrl = new AbortController();
      abortControllerRef.current = ctrl;

      try {
        let audioBase64: string | undefined;
        let mimeType: string | undefined;
        if (payload.audioBlob) {
          const arrBuf = await payload.audioBlob.arrayBuffer();
          audioBase64 = arrayBufferToBase64(arrBuf);
          mimeType = payload.audioBlob.type || 'audio/webm';
        }

        const history = turns
          .filter((tItem) => tItem.role === 'user' || tItem.role === 'assistant')
          .slice(-8)
          .map((tItem) => ({ role: tItem.role as 'user' | 'assistant', text: tItem.text }));

        const resp = await apiFetch(
          '/api/voice/converse',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              audioBase64,
              mimeType,
              transcriptText: payload.transcriptText,
              lang: callLang,
              voice,
              includeAudio: preferNeuralTts && !speakerMutedRef.current,
              history,
            }),
          },
          authToken
        );

        const data = (await resp.json()) as {
          transcript?: string;
          userTranscript?: string;
          replyText?: string;
          audioBase64?: string | null;
          ttsFallbackReason?: string;
          error?: string;
        };

        if (!resp.ok) {
          throw new Error(data.error || `Voice turn failed (HTTP ${resp.status})`);
        }

        const spokenTranscript = (data.userTranscript || data.transcript || '').trim();
        if (spokenTranscript) {
          appendTurn('user', spokenTranscript);
        } else if (payload.transcriptText) {
          appendTurn('user', payload.transcriptText);
        }

        const reply = data.replyText || '';
        const engineTag = data.audioBase64 ? `Gemini ${voice}` : 'Browser Voice / Text';
        appendTurn('assistant', reply, engineTag);
        onUsageChange();

        if (reply && callStateRef.current === 'processing') {
          await playReplyAudio(reply, data.audioBase64, data.ttsFallbackReason);
        } else if (callStateRef.current === 'processing') {
          setCallStateSync(mutedRef.current ? 'muted' : 'listening');
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setErrorMsg(err instanceof Error ? err.message : 'Voice conversation turn failed.');
        }
        if (callStateRef.current === 'processing') {
          setCallStateSync(mutedRef.current ? 'muted' : 'listening');
        }
      } finally {
        if (abortControllerRef.current === ctrl) {
          abortControllerRef.current = null;
        }
      }
    },
    [
      appendTurn,
      authToken,
      callLang,
      onUsageChange,
      playReplyAudio,
      preferNeuralTts,
      setCallStateSync,
      stopAiSpeech,
      turns,
      voice,
    ]
  );

  // Start Hands-Free VAD Loop
  const startVadLoop = useCallback(
    (stream: MediaStream) => {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      analyserRef.current = analyser;

      const dataArray = new Float32Array(analyser.fftSize);
      const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      const startSegmentRecording = () => {
        if (vadRecorderRef.current && vadRecorderRef.current.state !== 'inactive') return;
        const rec = mimeCandidate
          ? new MediaRecorder(stream, { mimeType: mimeCandidate })
          : new MediaRecorder(stream);
        vadChunksRef.current = [];
        discardSegmentRef.current = false;
        speechStartedAtRef.current = Date.now();
        lastVoiceAtRef.current = Date.now();

        rec.ondataavailable = (ev) => {
          if (ev.data.size > 0) vadChunksRef.current.push(ev.data);
        };
        rec.onstop = () => {
          vadRecorderRef.current = null;
          if (discardSegmentRef.current) {
            vadChunksRef.current = [];
            return;
          }
          const durationMs = Date.now() - speechStartedAtRef.current;
          const blob = new Blob(vadChunksRef.current, { type: rec.mimeType || 'audio/webm' });
          vadChunksRef.current = [];
          if (durationMs >= 350 && blob.size > 1200) {
            void sendVadUtterance({ audioBlob: blob });
          } else if (callStateRef.current === 'user_speaking') {
            setCallStateSync(mutedRef.current ? 'muted' : 'listening');
          }
        };
        vadRecorderRef.current = rec;
        rec.start(150);
      };

      const tick = () => {
        if (!analyserRef.current || callStateRef.current === 'ended' || callStateRef.current === 'idle') {
          return;
        }
        analyserRef.current.getFloatTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i] * dataArray[i];
        }
        const rms = Math.sqrt(sum / dataArray.length);
        setMicLevel(mutedRef.current ? 0 : Math.min(100, Math.round(rms * 420)));

        const threshold = vadThresholdRef.current;
        const now = Date.now();

        if (!mutedRef.current) {
          // Barge-in detection while AI is speaking (higher threshold + 3 consecutive frames to ignore speaker echo)
          if (callStateRef.current === 'ai_speaking') {
            if (rms > Math.max(threshold * 2.1, 0.05)) {
              bargeInFramesRef.current += 1;
              if (bargeInFramesRef.current >= 4) {
                bargeInFramesRef.current = 0;
                stopAiSpeech();
                setCallStateSync('user_speaking');
                startSegmentRecording();
              }
            } else {
              bargeInFramesRef.current = 0;
            }
          } else if (callStateRef.current === 'listening') {
            if (rms > threshold) {
              setCallStateSync('user_speaking');
              startSegmentRecording();
            }
          } else if (callStateRef.current === 'user_speaking') {
            if (rms > threshold) {
              lastVoiceAtRef.current = now;
            } else if (now - lastVoiceAtRef.current > 1100) {
              // Silence detected -> finalize speech segment and auto-send
              if (vadRecorderRef.current && vadRecorderRef.current.state === 'recording') {
                vadRecorderRef.current.stop();
              }
            } else if (now - speechStartedAtRef.current > 20000) {
              // Max 20s per auto-segment
              if (vadRecorderRef.current && vadRecorderRef.current.state === 'recording') {
                vadRecorderRef.current.stop();
              }
            }
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [sendVadUtterance, setCallStateSync, stopAiSpeech]
  );

  // Schedule 24kHz PCM chunk playback for Gemini Live WebSocket
  const playLivePcmChunk = useCallback((base64Pcm: string) => {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!livePlaybackCtxRef.current) {
      livePlaybackCtxRef.current = new Ctx({ sampleRate: 24000 });
      liveNextPlayTimeRef.current = livePlaybackCtxRef.current.currentTime;
    }
    const ctx = livePlaybackCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (speakerMutedRef.current) return;

    const bytes = base64ToUint8Array(base64Pcm);
    const pcm16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
      float32[i] = pcm16[i] / 32768;
    }

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    if (liveNextPlayTimeRef.current < now) {
      liveNextPlayTimeRef.current = now + 0.02;
    }
    src.start(liveNextPlayTimeRef.current);
    liveNextPlayTimeRef.current += buffer.duration;

    liveActiveSourcesRef.current.push(src);
    src.onended = () => {
      liveActiveSourcesRef.current = liveActiveSourcesRef.current.filter((x) => x !== src);
      if (liveActiveSourcesRef.current.length === 0 && callStateRef.current === 'ai_speaking') {
        setCallStateSync(mutedRef.current ? 'muted' : 'listening');
      }
    };
  }, [setCallStateSync]);

  // Start Gemini Live WebSocket Call using single-use short-lived WS ticket
  const startLiveWebSocketCall = useCallback(
    async (stream: MediaStream) => {
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({ lang: callLang, voice });

      try {
        const ticketResp = await apiFetch(
          '/api/auth/ws-ticket',
          { method: 'POST' },
          authToken
        );
        if (ticketResp.ok) {
          const ticketData = (await ticketResp.json()) as { ticket?: string };
          if (ticketData.ticket) qs.set('ticket', ticketData.ticket);
        }
      } catch {
        // Fallback to session cookie if ticket request fails transiently
      }

      const ws = new WebSocket(`${wsProto}//${window.location.host}/api/voice/live?${qs.toString()}`);
      wsRef.current = ws;

      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(analyser);
      analyser.connect(processor);
      processor.connect(ctx.destination);

      processor.onaudioprocess = (ev) => {
        if (mutedRef.current || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          setMicLevel(0);
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
        const rms = Math.sqrt(sum / input.length);
        setMicLevel(Math.min(100, Math.round(rms * 420)));

        if (rms > vadThresholdRef.current && callStateRef.current === 'listening') {
          setCallStateSync('user_speaking');
        }
        const pcm16 = downsampleTo16kPcm(input, ctx.sampleRate);
        wsRef.current.send(
          JSON.stringify({
            type: 'audio',
            audio: arrayBufferToBase64(pcm16.buffer as ArrayBuffer),
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data || '{}')) as {
            type: string;
            data?: string;
            text?: string;
            error?: string;
            reason?: string;
          };
          if (msg.type === 'ready') {
            setCallStateSync(mutedRef.current ? 'muted' : 'listening');
            setStatusNotice('Gemini Live WebSocket connected (16kHz in / 24kHz out).');
          } else if (msg.type === 'input_transcript' && msg.text) {
            liveInBufferRef.current += msg.text;
          } else if (msg.type === 'output_transcript' && msg.text) {
            liveOutBufferRef.current += msg.text;
            setLiveDraftText(liveOutBufferRef.current);
          } else if (msg.type === 'audio' && msg.data) {
            setCallStateSync('ai_speaking');
            playLivePcmChunk(msg.data);
          } else if (msg.type === 'interrupted') {
            stopAiSpeech();
          } else if (msg.type === 'turn_complete') {
            if (liveInBufferRef.current.trim()) {
              appendTurn('user', liveInBufferRef.current);
              liveInBufferRef.current = '';
            }
            if (liveOutBufferRef.current.trim()) {
              appendTurn('assistant', liveOutBufferRef.current, `Gemini Live (${voice})`);
              liveOutBufferRef.current = '';
              setLiveDraftText('');
            }
            if (liveActiveSourcesRef.current.length === 0) {
              setCallStateSync(mutedRef.current ? 'muted' : 'listening');
            }
            onUsageChange();
          } else if (msg.type === 'error') {
            setErrorMsg(msg.error || 'Gemini Live WebSocket error.');
          } else if (msg.type === 'closed') {
            setStatusNotice(`Live session closed${msg.reason ? `: ${msg.reason}` : ''}.`);
            endCall();
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        setErrorMsg('Gemini Live WebSocket connection failed. Try Hands-Free VAD Call mode.');
        endCall();
      };
      ws.onclose = () => {
        if (callStateRef.current !== 'ended' && callStateRef.current !== 'idle') {
          endCall();
        }
      };
    },
    [
      appendTurn,
      authToken,
      callLang,
      endCall,
      onUsageChange,
      playLivePcmChunk,
      setCallStateSync,
      stopAiSpeech,
      voice,
    ]
  );

  const startCall = async () => {
    setErrorMsg('');
    setStatusNotice('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg(
        'Microphone API (navigator.mediaDevices.getUserMedia) is unavailable in this browser or requires HTTPS.'
      );
      return;
    }

    setCallStateSync('connecting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      setMuted(false);
      mutedRef.current = false;

      if (engine === 'live') {
        await startLiveWebSocketCall(stream);
      } else {
        setCallStateSync('listening');
        setStatusNotice('Hands-free call active. Speak naturally — pause to auto-send.');
        startVadLoop(stream);
      }
    } catch (err) {
      setCallStateSync('idle');
      const domErr = err as DOMException | Error;
      if (domErr.name === 'NotAllowedError' || domErr.name === 'PermissionDeniedError') {
        setErrorMsg('Microphone permission was denied. Allow microphone access in browser settings.');
      } else if (domErr.name === 'NotFoundError') {
        setErrorMsg('No microphone device found on this device.');
      } else {
        setErrorMsg(domErr.message || 'Unable to initialize microphone call.');
      }
    }
  };

  const toggleCamera = async () => {
    if (cameraOn) {
      stopCamera();
      return;
    }
    setErrorMsg('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg(
        callLang === 'ur'
          ? 'اس براؤزر میں کیمرہ دستیاب نہیں ہے۔'
          : callLang === 'ar'
            ? 'الكاميرا غير متاحة في هذا المتصفح.'
            : 'Camera access (navigator.mediaDevices.getUserMedia) is unavailable in this browser.'
      );
      return;
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 } },
        audio: false,
      });
      videoStreamRef.current = camStream;
      setCameraOn(true);
      window.setTimeout(() => {
        if (videoElRef.current) {
          videoElRef.current.srcObject = camStream;
          void videoElRef.current.play().catch(() => {});
        }
      }, 40);

      videoTimerRef.current = window.setInterval(() => {
        const ws = wsRef.current;
        const vid = videoElRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN || !vid || vid.videoWidth === 0) return;
        const canvas = videoCanvasRef.current || document.createElement('canvas');
        videoCanvasRef.current = canvas;
        canvas.width = 480;
        canvas.height = 270;
        const c2d = canvas.getContext('2d');
        if (!c2d) return;
        c2d.drawImage(vid, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
        if (base64) {
          ws.send(JSON.stringify({ type: 'video', data: base64, mimeType: 'image/jpeg' }));
        }
      }, 1200);
    } catch (err) {
      stopCamera();
      const domErr = err as DOMException | Error;
      setErrorMsg(
        domErr.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in browser settings.'
          : domErr.message || 'Unable to start camera.'
      );
    }
  };

  const toggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    mutedRef.current = nextMuted;
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach((tr) => {
        tr.enabled = !nextMuted;
      });
    }
    if (nextMuted) {
      if (vadRecorderRef.current && vadRecorderRef.current.state === 'recording') {
        discardSegmentRef.current = true;
        vadRecorderRef.current.stop();
      }
      if (callStateRef.current === 'listening' || callStateRef.current === 'user_speaking') {
        setCallStateSync('muted');
      }
    } else if (callStateRef.current === 'muted') {
      setCallStateSync('listening');
    }
  };

  const sendCurrentSegmentNow = () => {
    if (vadRecorderRef.current && vadRecorderRef.current.state === 'recording') {
      discardSegmentRef.current = false;
      vadRecorderRef.current.stop();
    }
  };

  const sendManualTurnInCall = async () => {
    const text = manualCallText.trim();
    if (!text) return;
    setManualCallText('');

    if (engine === 'live' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      appendTurn('user', text);
      wsRef.current.send(JSON.stringify({ type: 'text', text }));
      setCallStateSync('processing');
      return;
    }

    if (callStateRef.current === 'idle' || callStateRef.current === 'ended') {
      setCallStateSync('listening');
    }
    await sendVadUtterance({ transcriptText: text });
  };

  // Editable Dictation handlers (SpeechRecognition + MediaRecorder->Gemini fallback)
  const toggleDictation = async () => {
    if (dictating) {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      if (dictMediaRecRef.current && dictMediaRecRef.current.state !== 'inactive') {
        dictMediaRecRef.current.stop();
      }
      setDictating(false);
      setDictationInterim('');
      return;
    }

    setErrorMsg('');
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
          onerror: (ev: { error?: string }) => void;
          onend: () => void;
          start: () => void;
          stop: () => void;
        };
        rec.lang = callLang === 'ur' ? 'ur-PK' : callLang === 'ar' ? 'ar-SA' : 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          let finals = '';
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const res = ev.results[i];
            const piece = res[0]?.transcript || '';
            if (res.isFinal) {
              finals += (finals ? ' ' : '') + piece;
            } else {
              interim += piece;
            }
          }
          if (finals.trim()) {
            setDictatedText((prev) =>
              prev.trim() ? `${prev.trim()} ${finals.trim()}` : finals.trim()
            );
          }
          setDictationInterim(interim);
        };
        rec.onerror = () => {
          setDictating(false);
          setDictationInterim('');
          setDictationMode('idle');
        };
        rec.onend = () => {
          setDictating(false);
          setDictationInterim('');
          setDictationMode('idle');
        };
        speechRecRef.current = rec;
        setDictationMode('speech-rec');
        setDictating(true);
        rec.start();
        return;
      } catch {
        // Fall through to MediaRecorder fallback
      }
    }

    // Real audio recording -> Gemini /api/voice/transcribe fallback
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg('Neither Browser SpeechRecognition nor Microphone capture is supported here.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      dictStreamRef.current = stream;
      const rec = new MediaRecorder(stream);
      dictChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) dictChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        dictStreamRef.current = null;
        dictMediaRecRef.current = null;
        setDictationMode('idle');
        const blob = new Blob(dictChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        dictChunksRef.current = [];
        if (blob.size < 400) return;

        setDictationBusy(true);
        try {
          const buf = await blob.arrayBuffer();
          const base64 = arrayBufferToBase64(buf);
          const resp = await apiFetch(
            '/api/voice/transcribe',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64: base64,
                mimeType: blob.type || 'audio/webm',
                lang: callLang,
              }),
            },
            authToken
          );
          const data = (await resp.json()) as { text?: string; error?: string };
          if (!resp.ok) throw new Error(data.error || 'Transcription failed');
          if (data.text) {
            setDictatedText((prev) =>
              prev.trim() ? `${prev.trim()} ${data.text!.trim()}` : data.text!.trim()
            );
          }
          onUsageChange();
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Dictation transcription failed');
        } finally {
          setDictationBusy(false);
        }
      };
      dictMediaRecRef.current = rec;
      setDictationMode('recorder-fallback');
      setDictating(true);
      rec.start();
    } catch {
      setErrorMsg('Microphone permission denied or unavailable.');
    }
  };

  const isCallActive =
    callState !== 'idle' && callState !== 'ended';

  const callBadgeText: Record<CallState, string> = {
    idle: lang === 'ur' ? 'کال کے لیے تیار' : lang === 'ar' ? 'جاهز للمكالمة' : 'Ready to Call',
    connecting: lang === 'ur' ? 'مائیک جڑ رہا ہے...' : lang === 'ar' ? 'جارٍ الاتصال...' : 'Connecting Mic...',
    listening: lang === 'ur' ? 'سن رہا ہے (ہینڈز فری)' : lang === 'ar' ? 'يستمع الآن' : 'Listening (Hands-Free VAD)',
    user_speaking: lang === 'ur' ? 'آپ بول رہے ہیں...' : lang === 'ar' ? 'أنت تتحدث...' : 'You Are Speaking...',
    processing: lang === 'ur' ? 'جواب تیار ہو رہا ہے...' : lang === 'ar' ? 'جارٍ تحضير الرد...' : 'Thinking & Preparing Voice...',
    ai_speaking: lang === 'ur' ? 'AI بول رہا ہے' : lang === 'ar' ? 'الذكاء يتحدث' : 'AI Speaking (Speak to Interrupt)',
    muted: lang === 'ur' ? 'مائیک بند ہے' : lang === 'ar' ? 'الميكروفون مكتوم' : 'Microphone Muted',
    ended: lang === 'ur' ? 'کال ختم ہوئی' : lang === 'ar' ? 'انتهت المكالمة' : 'Call Ended',
  };

  const callBadgeColor: Record<CallState, string> = {
    idle: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    connecting: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    listening: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
    user_speaking: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
    processing: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300',
    ai_speaking: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300',
    muted: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
    ended: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div dir="auto" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}
      {statusNotice && (
        <div dir="auto" className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-700 dark:text-blue-300">
          {statusNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Voice Call Console */}
        <div className="lg:col-span-7 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Radio className="w-5 h-5 text-blue-600" />
                <span>
                  {lang === 'ur'
                    ? 'ریئل ٹائم AI وائس و ویڈیو کال'
                    : lang === 'ar'
                      ? 'مكالمة صوت وفيديو مباشرة'
                      : 'Real-Time AI Voice Call'}
                </span>
              </h2>
              <p dir="auto" className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'ur'
                  ? 'آواز کی شناخت اور فوری رکاوٹ (Barge-In) کے ساتھ دو طرفہ گفتگو'
                  : lang === 'ar'
                    ? 'محادثة صوتية ثنائية الاتجاه مع كشف الصوت وإمكانية المقاطعة'
                    : 'Hands-free two-way phone conversation with voice activity detection & barge-in interrupt'}
              </p>
            </div>
            <span className={`px-3 py-1 rounded-md text-xs font-semibold ${callBadgeColor[callState]}`}>
              {callBadgeText[callState]}
            </span>
          </div>

          {/* Browser & Mic Capability Status Bar */}
          {(() => {
            const hasMicApi = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
            const hasSpeechRec =
              typeof window !== 'undefined' &&
              Boolean(
                (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
                  (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
              );
            const hasTts = typeof window !== 'undefined' && 'speechSynthesis' in window;
            const hasWs = typeof window !== 'undefined' && 'WebSocket' in window;
            const chips = [
              { label: 'Mic API', ok: hasMicApi },
              { label: 'Web SpeechRec', ok: hasSpeechRec },
              { label: 'Browser Voices', ok: hasTts },
              { label: 'Live WS', ok: hasWs },
            ];
            return (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {chips.map((c) => (
                  <span
                    key={c.label}
                    className={`px-2 py-0.5 rounded border font-mono ${
                      c.ok
                        ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {c.label}: {c.ok ? 'OK' : 'Fallback'}
                  </span>
                ))}
              </div>
            );
          })()}

          {/* Engine, Language & Voice Config */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400">
                {lang === 'ur' ? 'کال انجن' : lang === 'ar' ? 'محرك المكالمة' : 'Call Engine'}
              </span>
              <select
                disabled={isCallActive}
                value={engine}
                onChange={(e) => setEngine(e.target.value as CallEngine)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
              >
                <option value="vad">Hands-Free VAD (Reliable + Fallback)</option>
                <option value="live">Gemini Live WebSocket (Native PCM)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400">
                {lang === 'ur' ? 'گفتگو کی زبان' : lang === 'ar' ? 'لغة المحادثة' : 'Spoken Language'}
              </span>
              <select
                disabled={isCallActive}
                value={callLang}
                onChange={(e) => setCallLang(e.target.value as Lang)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
              >
                <option value="en">English (EN)</option>
                <option value="ur">Urdu (اردو)</option>
                <option value="ar">Arabic (العربية)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400">
                {lang === 'ur' ? 'AI آواز' : lang === 'ar' ? 'صوت الذكاء' : 'AI Voice'}
              </span>
              <select
                disabled={isCallActive}
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
              >
                {CALL_VOICES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Live Mic Meter & VAD Sensitivity */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {lang === 'ur' ? 'مائیک لیول' : lang === 'ar' ? 'مستوى الميكروفون' : 'Microphone Level'}
              </span>
              <span className="font-mono tabular-nums text-slate-500">{micLevel}%</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full transition-all duration-75 ${
                  callState === 'user_speaking'
                    ? 'bg-blue-600'
                    : muted
                      ? 'bg-red-500'
                      : 'bg-emerald-500'
                }`}
                style={{ width: `${micLevel}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 flex-1 min-w-[180px]">
                <span className="text-slate-500 whitespace-nowrap">
                  {lang === 'ur' ? 'حساسیت' : lang === 'ar' ? 'حساسية الميكروفون' : 'Mic Sensitivity'}
                </span>
                <input
                  type="range"
                  min={10}
                  max={90}
                  value={vadSensitivity}
                  onChange={(e) => setVadSensitivity(Number(e.target.value))}
                  className="flex-1"
                />
              </label>
              {engine === 'vad' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferNeuralTts}
                    onChange={(e) => setPreferNeuralTts(e.target.checked)}
                  />
                  <span>
                    {lang === 'ur'
                      ? 'پہلے Gemini WAV آواز آزمائیں'
                      : lang === 'ar'
                        ? 'جرب صوت Gemini WAV أولاً'
                        : 'Try Gemini Neural WAV first (auto-falls back to Browser Voice)'}
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* Primary Call Controls */}
          <div className="flex flex-wrap gap-2">
            {!isCallActive ? (
              <button
                type="button"
                onClick={() => void startCall()}
                className="min-h-[44px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                <Phone className="w-4 h-4" />
                <span>{lang === 'ur' ? 'وائس کال شروع کریں' : lang === 'ar' ? 'بدء المكالمة' : 'Start Voice Call'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={endCall}
                className="min-h-[44px] px-5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                <PhoneOff className="w-4 h-4" />
                <span>{lang === 'ur' ? 'کال بند کریں' : lang === 'ar' ? 'إنهاء المكالمة' : 'End Call'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={!isCallActive}
              onClick={toggleMute}
              className={`min-h-[44px] px-4 rounded-lg border text-sm font-medium inline-flex items-center gap-2 disabled:opacity-40 ${
                muted
                  ? 'border-red-500 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>
                {muted
                  ? lang === 'ur'
                    ? 'مائیک کھولیں'
                    : lang === 'ar'
                      ? 'إلغاء الكتم'
                      : 'Unmute Mic'
                  : lang === 'ur'
                    ? 'مائیک بند'
                    : lang === 'ar'
                      ? 'كتم الميكروفون'
                      : 'Mute Mic'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSpeakerMuted((v) => !v)}
              className="min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium inline-flex items-center gap-2"
            >
              {speakerMuted ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4" />}
              <span>
                {speakerMuted
                  ? lang === 'ur'
                    ? 'اسپیکر بند'
                    : lang === 'ar'
                      ? 'السماعة مكتومة'
                      : 'Speaker Off'
                  : lang === 'ur'
                    ? 'اسپیکر آن'
                    : lang === 'ar'
                      ? 'السماعة نشطة'
                      : 'Speaker On'}
              </span>
            </button>

            <button
              type="button"
              disabled={callState !== 'ai_speaking' && callState !== 'processing'}
              onClick={stopAiSpeech}
              className="min-h-[44px] px-4 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              <Hand className="w-4 h-4" />
              <span>{lang === 'ur' ? 'AI آواز روکیں' : lang === 'ar' ? 'إيقاف الصوت' : 'Stop AI Speech'}</span>
            </button>

            {engine === 'live' && (
              <button
                type="button"
                onClick={() => void toggleCamera()}
                className={`min-h-[44px] px-4 rounded-lg border text-sm font-medium inline-flex items-center gap-2 ${
                  cameraOn
                    ? 'border-blue-500 bg-blue-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {cameraOn ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                <span>
                  {cameraOn
                    ? callLang === 'ur'
                      ? 'کیمرہ بند کریں'
                      : callLang === 'ar'
                        ? 'إيقاف الكاميرا'
                        : 'Stop Camera'
                    : callLang === 'ur'
                      ? 'لائیو کیمرہ (ویڈیو)'
                      : callLang === 'ar'
                        ? 'كاميرا مباشرة'
                        : 'Live Camera (1 FPS)'}
                </span>
              </button>
            )}

            {engine === 'vad' && callState === 'user_speaking' && (
              <button
                type="button"
                onClick={sendCurrentSegmentNow}
                className="min-h-[44px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                <Send className="w-4 h-4" />
                <span>Send Utterance</span>
              </button>
            )}
          </div>

          {cameraOn && (
            <div className="rounded-lg border border-blue-500/40 bg-black overflow-hidden relative max-w-xs">
              <video
                ref={videoElRef}
                autoPlay
                playsInline
                muted
                className="w-full h-40 object-cover"
              />
              <span className="absolute bottom-2 start-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-mono">
                {isCallActive ? 'LIVE 1 FPS' : 'CAMERA READY'}
              </span>
            </div>
          )}

          {/* Live Call Transcript Log */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-950/50 p-3 space-y-2.5 max-h-64 overflow-y-auto">
            {turns.length === 0 && !liveDraftText ? (
              <p dir="auto" className="text-xs text-slate-400 text-center py-8">
                {lang === 'ur'
                  ? 'کال شروع کریں یا لائیو گفتگو دیکھنے کے لیے نیچے پیغام لکھ کر بھیجیں۔'
                  : lang === 'ar'
                    ? 'ابدأ المكالمة أو أرسل رسالة أدناه لمشاهدة سجل المحادثة المباشر.'
                    : 'Start a call or send a spoken/text message below to see the live conversation log.'}
              </p>
            ) : (
              <>
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                        turn.role === 'user'
                          ? 'bg-blue-600 text-white'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      <p dir="auto" className="whitespace-pre-wrap break-words">{turn.text}</p>
                      {turn.audioEngine && (
                        <p className="text-[10px] opacity-70 mt-1 font-mono">{turn.audioEngine}</p>
                      )}
                    </div>
                  </div>
                ))}
                {liveDraftText && (
                  <div className="flex flex-col items-start">
                    <div dir="auto" className="max-w-[85%] rounded-lg px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-blue-400 text-slate-800 dark:text-slate-100">
                      {liveDraftText}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Type / Speak fallback input inside call */}
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              dir="auto"
              value={manualCallText}
              onChange={(e) => setManualCallText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendManualTurnInCall();
              }}
              placeholder={
                lang === 'ur'
                  ? 'یا AI کو بول کر سننے کے لیے یہاں پیغام لکھیں...'
                  : lang === 'ar'
                    ? 'أو اكتب رسالة لتسمع رد الذكاء في هذه المكالمة...'
                    : 'Or type a message to hear AI speak in this call...'
              }
              className="flex-1 min-w-0 sm:min-w-[200px] min-h-[40px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <button
              type="button"
              disabled={!manualCallText.trim() || callState === 'processing'}
              onClick={() => void sendManualTurnInCall()}
              className="min-h-[40px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{lang === 'ur' ? 'بول کر بھیجیں' : lang === 'ar' ? 'إرسال ونطق' : 'Speak Turn'}</span>
            </button>
            {turns.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const md = turns
                      .map((x) => `**${x.role.toUpperCase()}**: ${x.text}`)
                      .join('\n\n');
                    onSaveOutput(`Voice Call (${callLang.toUpperCase()})`, md, 'voice');
                    setSavedCallLog(true);
                    setTimeout(() => setSavedCallLog(false), 1500);
                  }}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savedCallLog ? t.common.saved : t.common.saveFile}</span>
                </button>
                <button
                  type="button"
                  aria-label={t.common.clear}
                  title={t.common.clear}
                  onClick={() =>
                    setPendingConfirm({
                      title: t.common.clear,
                      message: t.common.confirmDelete,
                      action: () => setTurns([]),
                    })
                  }
                  className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-red-600 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Editable Speech-to-Text Dictation Pad */}
        <div className="lg:col-span-5 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'ur'
                ? 'اسپیچ ٹو ٹیکسٹ ڈکٹیشن (قابلِ ترمیم)'
                : lang === 'ar'
                  ? 'الإملاء الصوتي (قابل للتعديل)'
                  : 'Speech-to-Text Dictation (Editable)'}
            </h2>
            <p dir="auto" className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'ur'
                ? 'لائیو وائس ٹائپنگ مع خودکار جیمینائی آڈیو بیک اپ۔ بھیجنے سے پہلے متن تبدیل کریں۔'
                : lang === 'ar'
                  ? 'إملاء صوتي مباشر مع نسخ Gemini الاحتياطي. عدّل النص بحرية قبل النسخ أو الحفظ.'
                  : 'Live Web Speech API dictation with automatic Gemini audio-recorder fallback. Edit text freely before copying or sending.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleDictation()}
              disabled={dictationBusy}
              className={`min-h-[44px] px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 ${
                dictating
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
              }`}
            >
              {dictating ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>
                {dictationBusy
                  ? t.common.loading
                  : dictating
                    ? lang === 'ur'
                      ? 'ڈکٹیشن روکیں'
                      : lang === 'ar'
                        ? 'إيقاف الإملاء'
                        : 'Stop Dictation'
                    : lang === 'ur'
                      ? 'ڈکٹیشن شروع کریں'
                      : lang === 'ar'
                        ? 'بدء الإملاء'
                        : 'Start Dictation'}
              </span>
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              {dictating
                ? dictationMode === 'speech-rec'
                  ? 'Live SpeechRec'
                  : 'Mic -> Gemini STT'
                : callLang.toUpperCase()}
            </span>
          </div>

          {dictationInterim && (
            <div dir="auto" className="px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-700 dark:text-blue-300">
              {dictationInterim}
            </div>
          )}

          <textarea
            rows={8}
            dir="auto"
            value={dictatedText}
            onChange={(e) => setDictatedText(e.target.value)}
            placeholder={
              lang === 'ur'
                ? 'مائیک سے بولیں یا یہاں متن لکھیں / ترمیم کریں (اردو، انگریزی، عربی)...'
                : lang === 'ar'
                  ? 'تحدث عبر الميكروفون أو اكتب النص وحرره هنا (العربية والإنجليزية والأردية)...'
                  : 'Speak via microphone or type/edit your dictated transcript here (supports English, Urdu, and Arabic)...'
            }
            className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!dictatedText.trim()}
              onClick={() => {
                void navigator.clipboard.writeText(dictatedText);
                setCopiedDictation(true);
                setTimeout(() => setCopiedDictation(false), 1500);
              }}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5"
            >
              {copiedDictation ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedDictation ? t.common.copied : t.common.copy}</span>
            </button>

            <button
              type="button"
              disabled={!dictatedText.trim()}
              onClick={() => onSaveOutput('Dictated Note', dictatedText, 'voice')}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t.common.saveFile}</span>
            </button>

            <button
              type="button"
              disabled={!dictatedText.trim()}
              onClick={() => {
                setManualCallText(dictatedText.trim());
              }}
              className="min-h-[38px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 text-xs font-medium"
            >
              {lang === 'ur' ? 'کال ان پٹ میں بھیجیں' : lang === 'ar' ? 'إرسال إلى المكالمة' : 'Send to Call Input'}
            </button>

            <button
              type="button"
              disabled={!dictatedText}
              onClick={() =>
                setPendingConfirm({
                  title: t.common.clear,
                  message: t.common.confirmDelete,
                  action: () => setDictatedText(''),
                })
              }
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-xs text-red-600"
            >
              {t.common.clear}
            </button>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || t.common.confirm}
        message={pendingConfirm?.message || t.common.confirmDelete}
        confirmLabel={t.common.confirm}
        cancelLabel={t.common.cancel}
        destructive
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const run = pendingConfirm?.action;
          setPendingConfirm(null);
          run?.();
        }}
      />
    </div>
  );
};
