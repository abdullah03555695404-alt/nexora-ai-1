import type {PgPool} from '../agents/postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import type {QueueStatus} from '../agents/queueStatus.ts';

export type MediaStage='research'|'script'|'image'|'video'|'qa'|'complete'|'failed';
export async function createMediaJob(pool:PgPool,input:{
  tenantId:string;idempotencyKey:string;publicationId?:string|null;payload:Record<string,unknown>;
}){
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const r=await client.query<{id:string;stage:MediaStage;status:QueueStatus}>(
      `INSERT INTO media_jobs(tenant_id,publication_id,idempotency_key,stage,input)
       VALUES($1,$2,$3,'research',$4::jsonb)
       ON CONFLICT(tenant_id,idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key
       RETURNING id,stage,status`,
      [input.tenantId,input.publicationId||null,input.idempotencyKey,JSON.stringify(input.payload)]
    );
    return r.rows[0];
  });
}
export async function claimMediaJob(pool:PgPool,tenantId:string,workerId:string,leaseSeconds=120){
  return withTenant(pool,{tenantId},async client=>{
    const tenant=await client.query<{max_concurrency:number}>(
      'SELECT max_concurrency FROM tenants WHERE id=$1 FOR UPDATE',[tenantId]
    );
    if(!tenant.rows[0])throw new Error('TENANT_NOT_FOUND');
    const active=await client.query<{count:string}>(
      "SELECT count(*)::text AS count FROM media_jobs WHERE tenant_id=$1 AND status='running'",
      [tenantId]
    );
    if(Number(active.rows[0]?.count||0)>=tenant.rows[0].max_concurrency)return null;
    const r=await client.query<{id:string;stage:MediaStage;input:Record<string,unknown>;attempts:number;max_attempts:number}>(
      `SELECT id,stage,input,attempts,max_attempts FROM media_jobs
       WHERE tenant_id=$1 AND status IN ('queued','retry_wait') AND available_at<=now()
       ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [tenantId]
    );
    const job=r.rows[0];
    if(!job)return null;
    const updated=await client.query(
      "UPDATE media_jobs SET status='running',lease_owner=$1,lease_until=now()+($2*interval '1 second'),attempts=attempts+1,updated_at=now() WHERE tenant_id=$3 AND id=$4 AND status IN ('queued','retry_wait')",
      [workerId,Math.max(15,Math.min(600,leaseSeconds)),tenantId,job.id]
    );
    if(updated.rowCount!==1)throw new Error('MEDIA_LEASE_LOST');
    return {...job,attempts:job.attempts+1};
  });
}
export async function advanceMediaJob(pool:PgPool,input:{
  tenantId:string;jobId:string;workerId:string;stage:MediaStage;output:Record<string,unknown>;
}){
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const r=await client.query(
      `UPDATE media_jobs SET stage=$1,output=COALESCE(output,'{}'::jsonb)||$2::jsonb,
       status=CASE WHEN $1='complete' THEN 'succeeded' ELSE 'queued' END,
       lease_owner=NULL,lease_until=NULL,updated_at=now()
       WHERE tenant_id=$3 AND id=$4 AND lease_owner=$5 AND status='running' AND lease_until>now()`,
      [input.stage,JSON.stringify(input.output),input.tenantId,input.jobId,input.workerId]
    );
    if(r.rowCount!==1)throw new Error('MEDIA_LEASE_LOST');
  });
}
export async function failMediaJob(pool:PgPool,input:{
  tenantId:string;jobId:string;workerId:string;attempts:number;maxAttempts:number;error:string;
}){
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const terminal=input.attempts>=input.maxAttempts;
    const delay=Math.min(6*60*60_000,30000*2**Math.max(0,input.attempts-1));
    const r=await client.query(
      "UPDATE media_jobs SET stage=CASE WHEN $1 THEN 'failed' ELSE stage END,status=CASE WHEN $1 THEN 'dead_letter' ELSE 'retry_wait' END,available_at=CASE WHEN $1 THEN now() ELSE now()+($2*interval '1 millisecond') END,last_error=$3,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$4 AND id=$5 AND lease_owner=$6 AND status='running' AND lease_until>now()",
      [terminal,delay,input.error.slice(0,2000),input.tenantId,input.jobId,input.workerId]
    );
    if(r.rowCount!==1)throw new Error('MEDIA_LEASE_LOST');
  });
}
