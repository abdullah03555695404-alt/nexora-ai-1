import React, { useState, useRef, useEffect } from 'react';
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
  const [companyRunId,setCompanyRunId]=useState<string|null>(null);
  const [opsStatus,setOpsStatus]=useState<{status:string;activeWorkers:number;tasks:Array<{state:string;count:number}>;media:Array<{status:string;count:number}>;social:Array<{status:string;count:number}>}|null>(null);
  const [opsError,setOpsError]=useState('');
  const [platforms,setPlatforms]=useState<Array<{id:string;name:string;url:string;docsUrl:string;category:string;capabilities:string[];status:string;notes:string}>>([]);
  const [platformsError,setPlatformsError]=useState('');
  const [employees,setEmployees]=useState<Array<{id:string;title:string;department:string;responsibilities:string[];employmentStatus:string;runtimeStatus:string}>>([]);
  const [employeesError,setEmployeesError]=useState('');
  useEffect(()=>{
    let alive=true;
    const refresh=async()=>{
      try{
        const response=await apiFetch('/api/company/status',{method:'GET'},authToken);
        const data=await response.json();
        if(!response.ok)throw new Error(data.error||'Dashboard unavailable');
        if(alive){setOpsStatus(data);setOpsError('');}
      }catch(error){if(alive)setOpsError(error instanceof Error?error.message:'Dashboard unavailable');}
    };
    void refresh();
    const timer=setInterval(()=>void refresh(),15000);
    return()=>{alive=false;clearInterval(timer);};
  },[authToken]);

  useEffect(()=>{
    let alive=true;
    const load=async()=>{
      try{
        const response=await apiFetch('/api/agents/platforms',{method:'GET'},authToken);
        const data=await response.json() as {platforms?:Array<{id:string;name:string;url:string;docsUrl:string;category:string;capabilities:string[];status:string;notes:string}>};
        if(!response.ok||!Array.isArray(data.platforms))throw new Error('Platform directory unavailable');
        if(alive){setPlatforms(data.platforms);setPlatformsError('');}
      }catch(error){if(alive)setPlatformsError(error instanceof Error?error.message:'Platform directory unavailable');}
    };
    void load();
    return()=>{alive=false;};
  },[authToken]);

  useEffect(()=>{
    let alive=true;
    const load=async()=>{
      try{
        const response=await apiFetch('/api/agents/workforce',{method:'GET'},authToken);
        const data=await response.json() as {employees?:Array<{id:string;title:string;department:string;responsibilities:string[];employmentStatus:string;runtimeStatus:string}>};
        if(!response.ok||!Array.isArray(data.employees))throw new Error('Employee roster unavailable');
        if(alive){setEmployees(data.employees);setEmployeesError('');}
      }catch(error){if(alive)setEmployeesError(error instanceof Error?error.message:'Employee roster unavailable');}
    };
    void load();
    return()=>{alive=false;};
  },[authToken]);
  const runningRef = useRef(false);
  const pausedRef = useRef(false);
  runningRef.current = running;
  pausedRef.current = paused;

  const handleBreakdown = async () => {
    if (!goalPrompt.trim() || running) return;
    setErrorMsg('');
    setRunning(true);
    setPaused(false);
    try {
      const resp = await apiFetch('/api/autonomous/breakdown',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({prompt:goalPrompt})
      },authToken);
      const data = await resp.json() as {
        success?:boolean;runId?:string;plan?:Array<{specialist:string;title:string;prompt:string;kind:string}>;error?:string
      };
      if(!resp.ok||!data.success||!data.runId||!Array.isArray(data.plan))
        throw new Error(data.error||'Company run could not be queued.');
      setCompanyRunId(data.runId);
      setTasks(data.plan.map((item,index)=>({
        id:data.runId+'-'+index,title:item.title,
        agent:item.specialist==='text'?'coder':item.specialist==='qa'?'tester':item.specialist==='publishing'?'architect':'debugger',
        status:'pending',prompt:item.prompt
      } as AgentTask)));
      setActiveTaskId(null);
    }catch(err){
      setErrorMsg(err instanceof Error?err.message:'Company orchestration failed.');
      setRunning(false);
    }
  };

  const executeLoop = async (initialTasks: AgentTask[]) => {
    let currentTasks = [...initialTasks];
    for (let i = 0; i < currentTasks.length; i++) {
      while (pausedRef.current && runningRef.current) {
        await new Promise((r) => setTimeout(r, 400));
      }
      if (!runningRef.current) break;

      const t = currentTasks[i];
      setActiveTaskId(t.id);
      currentTasks[i] = { ...t, status: 'running' };
      setTasks([...currentTasks]);

      try {
        const resp = await apiFetch(
          '/api/autonomous/execute-task',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task: t }),
          },
          authToken
        );
        const data = (await resp.json()) as { success?: boolean; task?: AgentTask; error?: string };
        if (!resp.ok || !data.success || !data.task) {
          throw new Error(data.error || `Task ${t.id} execution failed.`);
        }
        currentTasks[i] = data.task;
        setTasks([...currentTasks]);
      } catch (err) {
        currentTasks[i] = {
          ...t,
          status: 'failed',
          error: err instanceof Error ? err.message : 'Execution error',
          testResult: 'FAIL',
        };
        setTasks([...currentTasks]);
        setErrorMsg(currentTasks[i].error || 'Task failed');
        break;
      }
    }
    setRunning(false);
    setActiveTaskId(null);
  };

  useEffect(()=>{
    if(!companyRunId)return;
    let alive=true;
    const refresh=async()=>{
      try{
        const response=await apiFetch('/api/autonomous/runs/'+encodeURIComponent(companyRunId),{method:'GET'},authToken);
        const data=await response.json() as {run?:{status:string};agents?:Array<{task_id:string;agent_key:string;status:string;input?:{title?:string;prompt?:string};output?:unknown;error?:string}>;error?:string};
        if(!response.ok)throw new Error(data.error||'Run status unavailable');
        if(!alive||!data.agents)return;
        setTasks(data.agents.map((agent,index)=>({
          id:agent.task_id||companyRunId+'-'+index,
          title:agent.input?.title||'Agent task',
          agent:agent.agent_key==='text'?'coder':agent.agent_key==='qa'?'tester':agent.agent_key==='publishing'?'architect':'debugger',
          status:agent.status==='succeeded'?'completed':agent.status==='running'?'running':agent.status==='failed'||agent.status==='dead_letter'?'failed':'pending',
          prompt:agent.input?.prompt||'',
          output:agent.output?typeof agent.output==='string'?agent.output:JSON.stringify(agent.output,null,2):undefined,
          error:agent.error
        } as AgentTask)));
        if(['completed','failed','cancelled'].includes(data.run?.status||''))setRunning(false);
      }catch(error){if(alive)setErrorMsg(error instanceof Error?error.message:'Run status unavailable');}
    };
    void refresh();
    const timer=setInterval(()=>void refresh(),5000);
    return()=>{alive=false;clearInterval(timer);};
  },[companyRunId,authToken]);

  const agentIcons = {
    architect: <Cpu className="w-4 h-4 text-purple-400" />,
    coder: <Code2 className="w-4 h-4 text-blue-400" />,
    tester: <ShieldCheck className="w-4 h-4 text-emerald-400" />,
    debugger: <Wrench className="w-4 h-4 text-amber-400" />,
  };

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-5">
      <div className="max-w-[920px] mx-auto w-full space-y-4">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{lang==='ur'?'کمپنی آپریشنز':'Company Operations'}</h3>
            <span className={`text-[11px] rounded-full px-2 py-1 ${opsStatus?.status==='ok'?'bg-emerald-500/10 text-emerald-500':'bg-amber-500/10 text-amber-500'}`}>
              {opsStatus?.status==='ok'?(lang==='ur'?'آن لائن':'Connected'):(lang==='ur'?'غیر تصدیق شدہ':'Not verified')}
            </span>
          </div>
          {opsError&&<p className="text-xs text-amber-500">{opsError}</p>}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl bg-[var(--surface-2)] p-3"><p className="text-[11px] text-[var(--muted)]">Workers</p><p className="text-xl font-semibold">{opsStatus?.activeWorkers??'—'}</p></div>
            <div className="rounded-xl bg-[var(--surface-2)] p-3"><p className="text-[11px] text-[var(--muted)]">Tasks</p><p className="text-xl font-semibold">{opsStatus?.tasks.reduce((n,x)=>n+x.count,0)??'—'}</p></div>
            <div className="rounded-xl bg-[var(--surface-2)] p-3"><p className="text-[11px] text-[var(--muted)]">Media jobs</p><p className="text-xl font-semibold">{opsStatus?.media.reduce((n,x)=>n+x.count,0)??'—'}</p></div>
            <div className="rounded-xl bg-[var(--surface-2)] p-3"><p className="text-[11px] text-[var(--muted)]">Social posts</p><p className="text-xl font-semibold">{opsStatus?.social.reduce((n,x)=>n+x.count,0)??'—'}</p></div>
          </div>
          <p className="text-[11px] text-[var(--muted)]">Refreshes every 15 seconds. Counts are tenant-scoped database records, not proof of external provider availability.</p>
        </section>
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{lang==='ur'?'NEXORA کے AI ملازمین':'NEXORA AI Employees'}</h3>
            <span className="text-[11px] text-[var(--muted)]">{employees.length} / 38</span>
          </div>
          {employeesError&&<p className="text-xs text-amber-500">{employeesError}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {employees.map(employee=><article key={employee.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-1">
              <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">{employee.title}</p><span className="text-[10px] rounded-md px-2 py-1 bg-amber-500/10 text-amber-500">{lang==='ur'?'ترتیب دیا گیا':'Configured'}</span></div>
              <p className="text-[11px] text-[var(--muted)]">{employee.department}</p>
              <ul className="list-disc pl-4 text-[11px] text-[var(--muted)]">{employee.responsibilities.map(item=><li key={item}>{item}</li>)}</ul>
              <p className="text-[10px] text-[var(--muted)]">{lang==='ur'?'عملی حالت: ابھی چل نہیں رہا':'Runtime: not started'}</p>
            </article>)}
          </div>
        </section>
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{lang==='ur'?'بیرونی AI پلیٹ فارمز':'External AI Platforms'}</h3>
            <span className="text-[11px] text-[var(--muted)]">{platforms.length} {lang==='ur'?'درج شدہ':'listed'}</span>
          </div>
          {platformsError&&<p className="text-xs text-amber-500">{platformsError}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {platforms.map(platform=><article key={platform.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2"><a href={platform.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[var(--accent)] underline underline-offset-2">{platform.name}</a><span className="text-[10px] rounded-md px-2 py-1 bg-amber-500/10 text-amber-500">{lang==='ur'?'ابھی منسلک نہیں':'Not connected'}</span></div>
              <a href={platform.docsUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-[var(--accent)] underline underline-offset-2">{lang==='ur'?'سرکاری دستاویزات':'Official documentation'}</a>
              <p className="text-[11px] text-[var(--muted)]">{platform.capabilities.join(' · ')}</p>
              <p className="text-[11px] text-[var(--muted)]">{platform.notes}</p>
            </article>)}
          </div>
          <p className="text-[11px] text-[var(--muted)]">{lang==='ur'?'یہ اصل پلیٹ فارمز کے لنکس ہیں؛ اکاؤنٹ/API اجازت کے بغیر ان کی طرف سے کام چلانے کا دعویٰ نہیں کیا جاتا۔':'Official platform links. Live execution requires each provider account/API authorization.'}</p>
        </section>
        {/* Header */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent)]/15 border border-[var(--accent)]/30 flex items-center justify-center">
              <Bot className="w-5 h-5 text-[var(--accent)]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold">
                {lang === 'ur'
                  ? 'خودکار AI ٹیم اور سافٹ ویئر انجینئرنگ کا نظام'
                  : lang === 'ar'
                    ? 'فريق الذكاء الاصطناعي المستقل وهندسة البرمجيات'
                    : 'Autonomous AI Team & Software Engineering System'}
              </h2>
              <p className="text-xs text-[var(--muted)]">
                {lang === 'ur'
                  ? 'آرکیٹیکٹ، کوڈر، ٹیسٹر اور ڈیباگر ایجنٹس پر مشتمل خودکار پیداواری لوپ۔'
                  : lang === 'ar'
                    ? 'حلقة عمل تلقائية تتألف من مهندس معماري ومبرمج ومختبر ومصحح أخطاء.'
                    : 'Multi-agent orchestration loop with Architect, Coder, Tester, and Debugger specialists.'}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                dir="auto"
                disabled={running}
                value={goalPrompt}
                onChange={(e) => setGoalPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleBreakdown();
                }}
                placeholder={
                  lang === 'ur'
                    ? 'مثال کے طور پر: ایک جدید کار چلانے والا ٹاسک مینیجر ایپ بنائیں...'
                    : lang === 'ar'
                      ? 'مثال: أنشئ تطبيق إدارة مهام حديث...'
                      : 'e.g. Build a fully responsive Kanban board app with drag and drop...'
                }
                className="flex-1 min-h-[42px] px-3.5 text-xs sm:text-sm rounded-xl border border-[var(--border)] bg-[var(--surface-2)] disabled:opacity-50"
              />
              <button
                type="button"
                disabled={!goalPrompt.trim() || running}
                onClick={() => void handleBreakdown()}
                className="min-h-[42px] px-4 rounded-xl bg-[var(--accent)] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer shrink-0"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>
                  {lang === 'ur' ? 'ٹیم شروع کریں' : lang === 'ar' ? 'بدء الفريق' : 'Deploy Team'}
                </span>
              </button>
            </div>

            {running && (
              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-2 text-xs text-[var(--accent)] font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {lang === 'ur' ? 'ایجنٹس کام کر رہے ہیں...' : lang === 'ar' ? 'العملاء يعملون...' : 'Agents actively processing workflow...'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPaused(!paused)}
                    className="min-h-[32px] px-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {paused ? <Play className="w-3 h-3 text-emerald-500" /> : <Pause className="w-3 h-3 text-amber-500" />}
                    <span>{paused ? (lang === 'ur' ? 'دوبارہ شروع کریں' : 'Resume') : (lang === 'ur' ? 'روکیں' : 'Pause')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRunning(false);
                      setPaused(false);
                    }}
                    className="min-h-[32px] px-3 rounded-lg border border-red-500/30 text-red-500 text-xs inline-flex items-center gap-1 cursor-pointer"
                  >
                    <XCircle className="w-3 h-3" />
                    <span>{lang === 'ur' ? 'منسوخ' : 'Stop'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        {/* Tasks Stream */}
        {tasks.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--muted)] px-1">
              <span>{lang === 'ur' ? 'ٹاسک کیو اور ایجنٹ کی کارروائی' : 'Agent Pipeline & Tasks'} ({tasks.filter(t => t.status === 'completed').length}/{tasks.length})</span>
              <span className="font-mono">PASS / FAIL Audited</span>
            </div>

            <div className="space-y-2.5">
              {tasks.map((task, idx) => {
                const isRunning = task.id === activeTaskId;
                const isCompleted = task.status === 'completed';
                const isFailed = task.status === 'failed';
                return (
                  <div
                    key={task.id}
                    className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                      isRunning
                        ? 'border-[var(--accent)] bg-[var(--accent)]/5 shadow-md'
                        : isCompleted
                          ? 'border-emerald-500/30 bg-[var(--surface)]'
                          : isFailed
                            ? 'border-red-500/30 bg-[var(--surface)]'
                            : 'border-[var(--border)] bg-[var(--surface)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center shrink-0">
                          {agentIcons[task.agent]}
                        </div>
                        <div className="min-w-0">
                          <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--muted)] block">
                            Agent: {task.agent}
                          </span>
                          <h4 className="text-xs sm:text-sm font-semibold truncate text-[var(--text)]">
                            {idx + 1}. {task.title}
                          </h4>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {task.testResult && (
                          <span
                            className={`text-[11px] font-mono px-2 py-0.5 rounded-md font-bold ${
                              task.testResult === 'PASS'
                                ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                                : 'bg-red-500/15 text-red-500 border border-red-500/30'
                            }`}
                          >
                            {task.testResult}
                          </span>
                        )}
                        {isCompleted && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                        {isRunning && <Loader2 className="w-4 h-4 text-[var(--accent)] animate-spin" />}
                        {isFailed && <XCircle className="w-4 h-4 text-red-500" />}
                      </div>
                    </div>

                    <p className="text-xs text-[var(--muted)] italic">{task.prompt}</p>

                    {task.output && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 space-y-2">
                        <pre className="max-h-56 overflow-auto text-xs font-mono whitespace-pre-wrap break-words text-[var(--text)]">
                          {task.output}
                        </pre>
                        <div className="flex items-center justify-end gap-2 pt-1 border-t border-[var(--border)]">
                          {task.agent === 'coder' && onOpenInBuilder && (
                            <button
                              type="button"
                              onClick={() => {
                                const match = task.output?.match(/```(?:tsx|jsx|html)?\s*([\s\S]*?)```/i);
                                const code = match ? match[1].trim() : task.output || '';
                                onOpenInBuilder(code, 'Autonomous Component');
                              }}
                              className="min-h-[30px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                              <span>{lang === 'ur' ? 'بلڈر میں کھولیں' : 'Open in Builder'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              onSaveToVault({
                                title: `Autonomous Agent: ${task.agent.toUpperCase()}`,
                                kind: task.agent === 'coder' ? 'code' : 'note',
                                filename: `autonomous-${task.agent}.${task.agent === 'coder' ? 'tsx' : 'md'}`,
                                mimeType: task.agent === 'coder' ? 'text/tsx' : 'text/markdown',
                                content: task.output || '',
                                source: 'Autonomous AI Team',
                              });
                              setSavingId(task.id);
                              setTimeout(() => setSavingId(null), 1500);
                            }}
                            className="min-h-[30px] px-2.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>{savingId === task.id ? (lang === 'ur' ? 'محفوظ ہوگیا' : 'Saved!') : (lang === 'ur' ? 'والٹ میں محفوظ کریں' : 'Save to Vault')}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
