export type AgentLifecycleStatus='queued'|'running'|'succeeded'|'failed'|'cancelled';
export interface AgentLifecycleResult<T>{status:AgentLifecycleStatus;output?:T;error?:string;}
export async function runAgentLifecycle<T>(input:{
  taskId:string;run:()=>Promise<T>;signal?:AbortSignal;onStatus?:(status:AgentLifecycleStatus)=>void;
}):Promise<AgentLifecycleResult<T>> {
  const emit=(status:AgentLifecycleStatus)=>{
    try{input.onStatus?.(status);}catch{/* Observability must not break task execution. */}
  };
  emit('queued');
  if(input.signal?.aborted){emit('cancelled');return {status:'cancelled'};}
  emit('running');
  let abortListener:(()=>void)|undefined;
  const aborted=new Promise<AgentLifecycleResult<T>>(resolve=>{
    if(!input.signal)return;
    abortListener=()=>resolve({status:'cancelled'});
    input.signal.addEventListener('abort',abortListener,{once:true});
  });
  try{
    const work=Promise.resolve().then(input.run).then<AgentLifecycleResult<T>,AgentLifecycleResult<T>>(
      output=>({status:'succeeded',output}),
      error=>({status:'failed',error:safeErrorCode(error)})
    );
    const result=input.signal?await Promise.race([work,aborted]):await work;
    if(result.status==='cancelled'||input.signal?.aborted){emit('cancelled');return {status:'cancelled'};}
    emit(result.status);
    return result;
  }finally{
    if(abortListener)input.signal?.removeEventListener('abort',abortListener);
  }
}
function safeErrorCode(error:unknown):string {
  const raw=error instanceof Error?error.message:'AGENT_EXECUTION_FAILED';
  return /^[A-Z0-9_:-]{1,80}$/.test(raw)?raw:'AGENT_EXECUTION_FAILED';
}
