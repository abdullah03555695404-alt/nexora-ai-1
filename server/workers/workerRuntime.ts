import {setTimeout as delay} from 'node:timers/promises';
import type {PgPool} from '../agents/postgresQueue.ts';
import {recoverExpiredLeases} from '../agents/postgresQueue.ts';
import {processOneTask,type TaskHandlers} from './queueWorker.ts';
import {closePostgresPool} from '../db/postgres/pool.ts';

export interface WorkerRuntimeOptions {
  workerId:string;
  pollMs?:number;
  concurrency?:number;
  leaseSeconds?:number;
  heartbeatMs?:number;
  idleBackoffMaxMs?:number;
  reapEveryLoops?:number;
}
export interface WorkerRuntimeHandle {stop():Promise<void>;}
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
      const message=error instanceof Error?error.message:'unknown worker error';
      process.stderr.write(`[worker] loop error: ${message.slice(0,300)}\\n`);
      await delay(Math.min(idleMax,Math.max(pollMs,idleMs*2)),undefined,{signal}).catch(()=>undefined);
    }
  }
}
export async function startWorker(pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions):Promise<WorkerRuntimeHandle>{
  const controller=new AbortController();
  const workerId=options.workerId.trim();
  if(!workerId||workerId.length>128)throw new Error('NEXORA_WORKER_ID must be 1..128 characters.');
  await pool.query("INSERT INTO worker_leases(worker_id,state,heartbeat_at,lease_until,metadata) VALUES($1,'running',now(),now()+interval '2 minutes',$2::jsonb) ON CONFLICT(worker_id) DO UPDATE SET state='running',heartbeat_at=now(),lease_until=now()+interval '2 minutes',metadata=EXCLUDED.metadata",[workerId,JSON.stringify({pid:process.pid})]);
  const heartbeat=setInterval(()=>{void pool.query("UPDATE worker_leases SET heartbeat_at=now(),lease_until=now()+interval '2 minutes',state='running' WHERE worker_id=$1",[workerId]).catch(()=>process.stderr.write('[worker] heartbeat update failed\\n'));},30000);
  const running=runWorker(pool,handlers,options,controller.signal).finally(async()=>{
    clearInterval(heartbeat);
    await pool.query("UPDATE worker_leases SET state='stopped',lease_until=NULL,heartbeat_at=now() WHERE worker_id=$1",[workerId]).catch(()=>undefined);
  });
  let stopping:Promise<void>|null=null;
  const stop=()=>{if(!stopping)stopping=(async()=>{controller.abort();await running;await closePostgresPool();})();return stopping;};
  process.once('SIGINT',()=>{void stop();});
  process.once('SIGTERM',()=>{void stop();});
  return {stop};
}

import {
  createFairTenantScheduler,recoverTenantLeases
} from '../agents/tenantQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {processOneFairTenantTask} from './queueWorker.ts';

export async function runFairWorker(
  pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions,signal:AbortSignal
):Promise<void>{
  const concurrency=Math.max(1,Math.min(16,options.concurrency??2));
  const pollMs=Math.max(250,options.pollMs??2000);
  const claimNext=createFairTenantScheduler(pool,options.workerId);
  let loops=0;
  while(!signal.aborted){
    try{
      const work=await Promise.all(Array.from({length:concurrency},()=>processOneFairTenantTask(
        pool,handlers,{workerId:options.workerId,leaseSeconds:options.leaseSeconds,heartbeatMs:options.heartbeatMs},
        claimNext,signal
      )));
      if(++loops%10===0){
        const ids=await pool.query<{tenant_id:string}>('SELECT DISTINCT tenant_id FROM tenant_memberships ORDER BY tenant_id');
        for(const row of ids.rows)await recoverTenantLeases(pool,row.tenant_id,100);
      }
      if(!work.some(Boolean))await delay(pollMs,undefined,{signal});
    }catch(error){
      if(signal.aborted)break;
      process.stderr.write(`[tenant-worker] ${(error instanceof Error?error.message:'unknown error').slice(0,240)}\\n`);
      await delay(Math.min(15000,pollMs*3),undefined,{signal}).catch(()=>undefined);
    }
  }
}

export async function startFairTenantWorker(
  pool:PgPool,handlers:TaskHandlers,options:WorkerRuntimeOptions
):Promise<WorkerRuntimeHandle>{
  const workerId=options.workerId.trim();
  if(!workerId||workerId.length>128)throw new Error('Worker id must be 1..128 characters.');
  const controller=new AbortController();
  const tenants=await pool.query<{tenant_id:string}>(
    'SELECT DISTINCT tenant_id FROM tenant_memberships ORDER BY tenant_id'
  );
  for(const row of tenants.rows){
    await withTenant(pool,{tenantId:row.tenant_id},async client=>{
      await client.query(
        `INSERT INTO worker_leases(tenant_id,worker_id,state,heartbeat_at,lease_until,metadata)
         VALUES($1,$2,'running',now(),now()+interval '2 minutes',$3::jsonb)
         ON CONFLICT(tenant_id,worker_id) DO UPDATE SET state='running',
         heartbeat_at=now(),lease_until=now()+interval '2 minutes',metadata=EXCLUDED.metadata`,
        [row.tenant_id,workerId,JSON.stringify({pid:process.pid,mode:'fair-tenant-worker'})]
      );
    });
  }
  const heartbeat=setInterval(()=>{
    for(const row of tenants.rows){
      void withTenant(pool,{tenantId:row.tenant_id},client=>client.query(
        "UPDATE worker_leases SET heartbeat_at=now(),lease_until=now()+interval '2 minutes',state='running' WHERE tenant_id=$1 AND worker_id=$2",
        [row.tenant_id,workerId]
      )).catch(()=>process.stderr.write('[tenant-worker] heartbeat failed\\n'));
    }
  },30000);
  const running=runFairWorker(pool,handlers,options,controller.signal).finally(async()=>{
    clearInterval(heartbeat);
    for(const row of tenants.rows){
      await withTenant(pool,{tenantId:row.tenant_id},client=>client.query(
        "UPDATE worker_leases SET state='stopped',lease_until=NULL,heartbeat_at=now() WHERE tenant_id=$1 AND worker_id=$2",
        [row.tenant_id,workerId]
      )).catch(()=>undefined);
    }
  });
  let stopping:Promise<void>|null=null;
  const stop=()=>{
    if(!stopping)stopping=(async()=>{controller.abort();await running;await closePostgresPool();})();
    return stopping;
  };
  process.once('SIGINT',()=>{void stop();});
  process.once('SIGTERM',()=>{void stop();});
  return {stop};
}
