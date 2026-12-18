import type {PgPool,QueueTask} from '../agents/postgresQueue.ts';
import {checkpoint,complete,extendLease,fail} from '../agents/postgresQueue.ts';

export interface TaskExecutionContext {
  workerId:string;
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
    const result=await handler(task,{workerId,signal:combined.signal,checkpoint:async data=>checkpoint(pool,task.id,workerId,{...data,checkpointedAt:new Date().toISOString()})});
    if(leaseError)throw leaseError;
    if(combined.signal.aborted)throw new Error('WORKER_ABORTED');
    await checkpoint(pool,task.id,workerId,{phase:'ready_to_complete',completedAt:new Date().toISOString()});
    await complete(pool,task.id,workerId,result);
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
