import React, { useState, useRef } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronRight,
  Code2,
  Cpu,
  FileText,
  Loader2,
  Pause,
  Play,
  RefreshCcw,
  Save,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { Lang, VaultItem } from '../types/nexora';
import { apiFetch } from '../utils/api';

export interface AgentTask {
  id: string;
  title: string;
  agent: 'architect' | 'coder' | 'tester' | 'debugger';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'blocked';
  prompt: string;
  output?: string;
  error?: string;
  testResult?: 'PASS' | 'FAIL' | 'BLOCKED';
}

interface AutonomousTeamWorkspaceProps {
  lang: Lang;
  authToken?: string | null;
  onSaveToVault: (item: Omit<VaultItem, 'id' | 'createdAt'>) => void;
  onOpenInBuilder?: (code: string, projectName: string) => void;
}

export const AutonomousTeamWorkspace: React.FC<AutonomousTeamWorkspaceProps> = ({
  lang,
  authToken = null,
  onSaveToVault,
  onOpenInBuilder,
}) => {
  const [goalPrompt, setGoalPrompt] = useState('');
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const runningRef = useRef(false);
  const pausedRef = useRef(false);
  runningRef.current ¶»§q«^