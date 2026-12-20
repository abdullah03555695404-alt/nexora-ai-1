import type {PgPool,QueueTask} from '../agents/postgresQueue.ts';
import {checkpoint,complete,extendLease,fail} from '../agents/postgresQueue.ts';
import {runAgentLifecycle} from '../agents/agentLifecycle.ts';

export interface TaskExecutionContext {
  workerId:string;
  tenantId?:string;
  signal:AbortSignal;
  checkpoint(data:Record<string,unknown>):Promise<void>;
}
export type TaskHandler=(task:QueueTask,context:TaskExecutionContext)=>Promise<Record<string,unknown>>;
export interface TaskHandlers { [kind:string]:TaskHandler; }
export interface QueueWorkerOptions {workerId:string;leaseSeconds?:number;heartbeatMs?:number;}
export async function processOneTask(pool:PgPool,handlers:TaskHandlers,options:QueueWorkerOptions,signal:AbortSignal):Promise<boolean>{
  if(signal.aborted)return false;
  const workerId=options.workerId;
  const {claim}=await import('../agents/postgresQueue.ts');
  const task=await claim(pool,workerId,options.leaseSeconds??90);
  if(!task)return false;
  const handler=handlers[task.kind];
  if(!handler){
    await fail(pool,task,workerId,`No task handler registered for kind: ${task.kind}`);
    return true;
  }
  const heartbeatMs=options.heartbeatMs??30000;
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  let leaseError:Error|undefined;
  const heartbeatController=new AbortController();
  heartbeat=setInterval(()=>{void extendLease(pool,task.id,workerId,options.leaseSeconds??90).catch(error=>{leaseError=error instanceof Error?error:new Error('LEASE_LOST');heartbeatController.abort(leaseError);});},heartbeatMs);
  const combined=new AbortController();
  const abort=()=>combined.abort(signal.reason||heartbeatController.signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  heartbeatController.signal.addEventListener('abort',abort,{once:true});
  try{
    await checkpoint(pool,task.id,workerId,{phase:'started',startedAt:new Date().toISOString(),resume:task.checkpoint});
    const lifecycle=await runAgentLifecycle({taskId:task.id,signal:combined.signal,
      run:()=>handler(task,{workerId,signal:combined.signal,checkpoint:async data=>checkpoint(pool,task.id,workerId,{...data,checkpointedAt:new Date().toISOString()})}),
      onStatus:status=>process.stdout.write(JSON.stringify({level:'info',event:'agent_lifecycle',taskId:task.id,status})+'\\n')});
    if(leaseError)throw leaseError;
    if(lifecycle.status==='failed')throw new Error(lifecycle.error||'AGENT_EXECUTION_FAILED');
    if(lifecycle.status!=='succeeded'||combined.signal.aborted)throw new Error('WORKER_ABORTED');
    await checkpoint(pool,task.id,workerId,{phase:'ready_to_complete',completedAt:new Date().toISOString()});
    await complete(pool,task.id,workerId,lifecycle.output||{});
  }catch(error){
    const message=error instanceof Error?error.message:String(error);
    if(message==='LEASE_LOST'||leaseError?.message==='LEASE_LOST') return true;
    try{await fail(pool,task,workerId,message);}catch(failError){if(!(failError instanceof Error&&failError.message==='LEASE_LOST'))throw failError;}
  }finally{
    if(heartbeat)clearInterval(heartbeat);
    signal.removeEventListener('abort',abort);
    heartbeatController.abort();
  }
  return true;
}

import {
  checkpointTenantTask,completeTenantTask,extendTenantLease,failTenantTask
} from '../agents/tenantQueue.ts';

export interface FairTenantClaim {
  tenantId:string;
  task:QueueTask;
}
export type FairTenantClaimNext=()=>Promise<FairTenantClaim|null>;

/** Tenant-aware worker path. Handler code must honor context.signal. */
export async function processOneFairTenantTask(
  pool:PgPool,
  handlers:TaskHandlers,
  options:QueueWorkerOptions,
  claimNext:FairTenantClaimNext,
  signal:AbortSignal
):Promise<boolean>{
  if(signal.aborted)return false;
  const claimed=await claimNext();
  if(!claimed)return false;
  const {tenantId,task}=claimed;
  const workerId=options.workerId;
  const handler=handlers[task.kind];
  if(!handler){
    await failTenantTask(pool,tenantId,task,workerId,`No handler for task kind: ${task.kind}`);
    return true;
  }
  const leaseSeconds=options.leaseSeconds??90;
  const heartbeatMs=options.heartbeatMs??30000;
  const defaultTimeouts:Record<string,number>={
    research:90000,writing:120000,code:180000,website:240000,app:240000,
    image:300000,video:600000
  };
  const configuredTimeout=Number(process.env[`NEXORA_${task.kind.toUpperCase()}_TIMEOUT_MS`])||
    Number(process.env.NEXORA_TASK_TIMEOUT_MS)||defaultTimeouts[task.kind]||120000;
  const timeoutMs=Math.max(1000,Math.min(600000,configuredTimeout));
  const controller=new AbortController();
  let leaseError:Error|undefined;
  const abort=()=>controller.abort(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  const heartbeat=setInterval(()=>{
    void extendTenantLease(pool,tenantId,task.id,workerId,leaseSeconds)
      .catch(error=>{
        leaseError=error instanceof Error?error:new Error('LEASE_LOST');
        controller.abort(leaseError);
      });
  },heartbeatMs);
  try{
    await checkpointTenantTask(pool,tenantId,task.id,workerId,{
      phase:'started',startedAt:new Date().toISOString(),resume:task.checkpoint
    });
    let timeout:ReturnType<typeof setTimeout>|undefined;
    let timedOut=false;
    const work=runAgentLifecycle({taskId:task.id,signal:controller.signal,
      run:()=>handler(task,{
        workerId,tenantId,signal:controller.signal,
        checkpoint:data=>checkpointTenantTask(pool,tenantId,task.id,workerId,{
          ...data,checkpointedAt:new Date().toISOString()
        })
      }),
      onStatus:status=>process.stdout.write(JSON.stringify({level:'info',event:'agent_lifecycle',taskId:task.id,tenantId,status})+'\\n')
    });
    const timed= new Promise<never>((_,reject)=>{
      timeout=setTimeout(()=>{
        timedOut=true;
        controller.abort(new Error('TASK_TIMEOUT'));
        reject(new Error('TASK_TIMEOUT'));
      },timeoutMs);
    });
    try{
      const lifecycle=await Promise.race([work,timed]);
      if(timedOut)throw new Error('TASK_TIMEOUT');
      if(leaseError)throw leaseError;
      if(lifecycle.status==='failed')throw new Error(lifecycle.error||'AGENT_EXECUTION_FAILED');
      if(lifecycle.status!=='succeeded'||signal.aborted)throw new Error('WORKER_ABORTED');
      await completeTenantTask(pool,tenantId,task.id,workerId,lifecycle.output||{});
    }finally{
      if(timeout)clearTimeout(timeout);
    }
  }catch(error){
    const message=error instanceof Error?error.message:String(error);
    if(message!=='LEASE_LOST'&&leaseError?.message!=='LEASE_LOST'){
      try{await failTenantTask(pool,tenantId,task,workerId,message);}
      catch(failError){
        if(!(failError instanceof Error&&failError.message==='LEASE_LOST'))throw failError;
      }
    }
  }finally{
    clearInterval(heartbeat);
    signal.removeEventListener('abort',abort);
  }
  return true;
}
