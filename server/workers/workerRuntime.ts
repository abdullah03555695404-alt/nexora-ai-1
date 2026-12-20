import {notifyOpsAlert} from '../monitoring/alerts.ts';
import {setTimeout as delay} from 'node:timers/promises';
import type {PgPool} from '../agents/postgresQueue.ts';
import {recoverExpiredLeases} from '../agents/postgresQueue.ts';
import {processOneTask,type TaskHandlers} from './queueWorker.ts';
import {closePostgresPool} from '../db/postgres/pool.ts';
import {createAgentControl,type AgentControl,type AgentControlStatus} from '../agents/agentControl.ts';

export interface WorkerRuntimeOptions {
  workerId:string;
  pollMs?:number;
  concurrency?:number;
  leaseSeconds?:number;
  heartbeatMs?:number;
  idleBackoffMaxMs?:number;
  reapEveryLoops?:number;
}
export interface WorkerRuntimeHandle {readonly status:AgentControlStatus;pause():void;resume():void;stop():Promise<void>;}
export async function runWorker(pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions,signal:AbortSignal):Promise<void>{
  const pollMs=options.pollMs??3000;
  const idleMax=options.idleBackoffMaxMs??15000;
  const reapEvery=Math.max(1,options.reapEveryLoops??10);
  const concurrency=Math.max(1,Math.min(16,options.concurrency??1));
  let loops=0,idleMs=pollMs;
  while(!signal.aborted){
    try{
      if(++loops%reapEvery===0)await recoverExpiredLeases(pool,100);
      const results=await Promise.all(Array.from({length:concurrency},()=>processOneTask(pool,handlers,{workerId:options.workerId,leaseSeconds:options.leaseSeconds,heartbeatMs:options.heartbeatMs},signal)));
      const didWork=results.some(Boolean);
      idleMs=didWork?pollMs:Math.min(idleMax,Math.max(pollMs,idleMs*2));
      if(!didWork)await delay(idleMs,undefined,{signal});
    }catch(error){
      if(signal.aborted)break;
      const errorType=error instanceof Error?error.name:'unknown_error';
      process.stderr.write(`[worker] loop error: ${errorType.slice(0,80)}\\n`);
      void notifyOpsAlert('worker_loop_error', error instanceof Error ? error.name : 'unknown_error');
      await delay(Math.min(idleMax,Math.max(pollMs,idleMs*2)),undefined,{signal}).catch(()=>undefined);
    }
  }
}
export async function startWorker(
  pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions
):Promise<WorkerRuntimeHandle>{
  return startFairTenantWorker(pool,handlers,options);
}

import {
  createFairTenantScheduler,recoverTenantLeases
} from '../agents/tenantQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {listTenantIdsForWorker} from '../db/postgres/tenantIdentity.ts';
import {processOneFairTenantTask} from './queueWorker.ts';

export async function runFairWorker(
  pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions,signal:AbortSignal,control:AgentControl=createAgentControl()
):Promise<void>{
  const requestedConcurrency=options.concurrency??2;
  const requestedPollMs=options.pollMs??2000;
  if(!Number.isSafeInteger(requestedConcurrency)||requestedConcurrency<1||requestedConcurrency>16)
    throw new Error('NEXORA_WORKER_CONCURRENCY must be an integer from 1 to 16.');
  if(!Number.isSafeInteger(requestedPollMs)||requestedPollMs<250||requestedPollMs>60000)
    throw new Error('NEXORA_WORKER_POLL_MS must be an integer from 250 to 60000.');
  const concurrency=requestedConcurrency;
  const pollMs=requestedPollMs;
  const claimNext=createFairTenantScheduler(pool,options.workerId);
  let loops=0;
  while(!signal.aborted){
    if(!(await control.waitUntilResumed(signal)))break;
    if(control.status==='stopped')break;
    if(control.status==='paused')continue;
    try{
      const work=await Promise.all(Array.from({length:concurrency},()=>processOneFairTenantTask(
        pool,handlers,{workerId:options.workerId,leaseSeconds:options.leaseSeconds,heartbeatMs:options.heartbeatMs},
        claimNext,signal
      )));
      if(++loops%10===0){
        const ids=await listTenantIdsForWorker(pool);
        for(const tenantId of ids)await recoverTenantLeases(pool,tenantId,100);
      }
      if(!work.some(Boolean))await delay(pollMs,undefined,{signal});
    }catch(error){
      if(signal.aborted)break;
      const errorType=error instanceof Error?error.name:'unknown_error';
      process.stderr.write(`[tenant-worker] ${errorType.slice(0,80)}\\n`);
      void notifyOpsAlert('tenant_worker_error',error instanceof Error?error.name:'unknown_error');
      await delay(Math.min(15000,pollMs*3),undefined,{signal}).catch(()=>undefined);
    }
  }
}

export async function startFairTenantWorker(
  pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions
):Promise<WorkerRuntimeHandle>{
  const workerId=options.workerId.trim();
  if(!workerId||workerId.length>128)throw new Error('Worker id must be 1..128 characters.');
  const leaseSeconds=options.leaseSeconds??120;
  const heartbeatMs=options.heartbeatMs??30000;
  if(!Number.isSafeInteger(leaseSeconds)||leaseSeconds<15||leaseSeconds>600)
    throw new Error('NEXORA_WORKER_LEASE_SECONDS must be an integer from 15 to 600.');
  if(!Number.isSafeInteger(heartbeatMs)||heartbeatMs<250||heartbeatMs>60000||heartbeatMs>=leaseSeconds*1000)
    throw new Error('NEXORA_WORKER_HEARTBEAT_MS must be 250..60000 and shorter than the lease.');
  const controller=new AbortController();
  const control=createAgentControl();
  let tenantIds=await listTenantIdsForWorker(pool);
  for(const tenantId of tenantIds){
    await withTenant(pool,{tenantId},async client=>{
      await client.query(
        `INSERT INTO worker_leases(tenant_id,worker_id,state,heartbeat_at,lease_until,metadata)
         VALUES($1,$2,'running',now(),now()+($3 * interval '1 second'),$4::jsonb)
         ON CONFLICT(tenant_id,worker_id) DO UPDATE SET state='running',
         heartbeat_at=now(),lease_until=now()+($3 * interval '1 second'),metadata=EXCLUDED.metadata`,
        [tenantId,workerId,leaseSeconds,JSON.stringify({pid:process.pid,mode:'fair-tenant-worker'})]
      );
    });
  }
  const heartbeat=setInterval(()=>{
    void (async()=>{
      tenantIds=await listTenantIdsForWorker(pool);
      for(const tenantId of tenantIds){
        await withTenant(pool,{tenantId},client=>client.query(
        `INSERT INTO worker_leases(tenant_id,worker_id,state,heartbeat_at,lease_until,metadata)
         VALUES($1,$2,'running',now(),now()+($3 * interval '1 second'),'{}'::jsonb)
         ON CONFLICT(tenant_id,worker_id) DO UPDATE SET
           heartbeat_at=now(),lease_until=now()+($3 * interval '1 second'),state='running'`,
        [tenantId,workerId,leaseSeconds]
        ));
      }
    })().catch(()=>{process.stderr.write('[tenant-worker] heartbeat failed\\n');void notifyOpsAlert('tenant_worker_heartbeat_error','database_unavailable');});
  },heartbeatMs);
  const running=runFairWorker(pool,handlers,options,controller.signal,control).finally(async()=>{
    clearInterval(heartbeat);
    for(const tenantId of tenantIds){
      await withTenant(pool,{tenantId},client=>client.query(
        "UPDATE worker_leases SET state='stopped',lease_until=NULL,heartbeat_at=now() WHERE tenant_id=$1 AND worker_id=$2",
        [tenantId,workerId]
      )).catch(()=>undefined);
    }
  });
  let stopping:Promise<void>|null=null;
  const stop=()=>{
    if(!stopping)stopping=(async()=>{control.stop();controller.abort();await running;await closePostgresPool();})();
    return stopping;
  };
  process.once('SIGINT',()=>{void stop();});
  process.once('SIGTERM',()=>{void stop();});
  return {get status(){return control.status;},pause:control.pause,resume:control.resume,stop};
}
