import {withTenant} from '../db/postgres/tenant.ts';
import {normalizeQueueStatus,type QueueStatus} from './queueStatus.ts';
import {calculateRetryDelayMs,sanitizeQueueError,shouldDeadLetter} from './queueRetryPolicy.ts';
import {listTenantIdsForWorker} from '../db/postgres/tenantIdentity.ts';
export interface PgResult<T=Record<string,unknown>> {rows:T[];rowCount:number|null;}
export interface PgClient {query<T=Record<string,unknown>>(sql:string,params?:unknown[]):Promise<PgResult<T>>;release():void;}
export interface PgPool {connect():Promise<PgClient>;query<T=Record<string,unknown>>(sql:string,params?:unknown[]):Promise<PgResult<T>>;}
export interface QueueTask {state?:QueueStatus;id:string;owner_id:string;department:string;kind:string;title:string;prompt:string;priority:number;attempt:number;max_attempts:number;checkpoint:Record<string,unknown>;}
function validateEnqueueInput(input:{
  tenantId:string;ownerId:string;department:string;kind:string;title:string;prompt:string;
  priority?:number;maxAttempts?:number;idempotencyKey:string
}):void{
  const validText=(value:unknown,max:number)=>typeof value==='string'&&value.trim().length>0&&value.length<=max;
  if(!validText(input.ownerId,256)||
     typeof input.department!=='string'||!/^[a-z][a-z0-9_-]{1,63}$/i.test(input.department)||
     typeof input.kind!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/i.test(input.kind)||
     !validText(input.title,240)||
     !validText(input.prompt,50_000)||
     typeof input.idempotencyKey!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(input.idempotencyKey)||
     (input.priority!==undefined&&(!Number.isSafeInteger(input.priority)||input.priority<0||input.priority>100))||
     (input.maxAttempts!==undefined&&(!Number.isSafeInteger(input.maxAttempts)||input.maxAttempts<1||input.maxAttempts>8))){
    throw new Error('TASK_INPUT_INVALID');
  }
}
function validateWorkerLease(workerId:string,leaseSeconds:number):number{
  if(typeof workerId!=='string'||!workerId.trim()||workerId.length>128||
     !Number.isSafeInteger(leaseSeconds)||leaseSeconds<1)
    throw new Error('QUEUE_WORKER_INPUT_INVALID');
  return Math.max(15,Math.min(600,leaseSeconds));
}
export async function enqueue(pool:PgPool,input:{
  tenantId:string;ownerId:string;department:string;kind:string;title:string;prompt:string;
  priority?:number;maxAttempts?:number;idempotencyKey:string
}){
  validateEnqueueInput(input);
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const priority=input.priority??0;
    const maxAttempts=input.maxAttempts??3;
    const q=await client.query<{id:string;state:string}>(
      `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,priority,max_attempts,idempotency_key)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT(tenant_id,idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key
       RETURNING id,state`,
      [input.tenantId,input.ownerId.trim(),input.department,input.kind,input.title.trim(),input.prompt,
       priority,maxAttempts,input.idempotencyKey]
    );
    if(!q.rows[0])throw new Error('TASK_ENQUEUE_FAILED');
    await client.query("INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'task.queued','task',$3,$4::jsonb)",
      [input.tenantId,input.ownerId.trim(),q.rows[0].id,JSON.stringify({department:input.department,kind:input.kind})]);
    return {...q.rows[0],state:normalizeQueueStatus(q.rows[0].state)};
  });
}
export async function claim(pool:PgPool,workerId:string,leaseSeconds=90):Promise<QueueTask|null>{
  const safeLeaseSeconds=validateWorkerLease(workerId,leaseSeconds);
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const q=await c.query<QueueTask>(
      "SELECT id,owner_id,department,kind,title,prompt,priority,attempt,max_attempts,checkpoint FROM tasks WHERE state IN ('queued','retry_wait') AND available_at<=now() ORDER BY priority DESC,created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED"
    );
    const task=q.rows[0];
    if(!task){
      await c.query('COMMIT');
      return null;
    }
    await c.query(
      "UPDATE tasks SET state='running',lease_owner=$1,lease_until=now()+($2 * interval '1 second'),attempt=attempt+1,updated_at=now() WHERE id=$3",
      [workerId,safeLeaseSeconds,task.id]
    );
    await c.query(
      "INSERT INTO audit_logs(actor,event,entity_type,entity_id,details) VALUES($1,'task.claimed','task',$2,$3::jsonb)",
      [workerId,task.id,JSON.stringify({attempt:task.attempt+1})]
    );
    await c.query('COMMIT');
    return {...task,state:'running',attempt:task.attempt+1};
  }catch(error){
    try{await c.query('ROLLBACK');}catch{}
    throw error;
  }finally{
    c.release();
  }
}
export async function checkpoint(pool:PgPool,taskId:string,workerId:string,data:Record<string,unknown>){const r=await pool.query("UPDATE tasks SET checkpoint=$1::jsonb,updated_at=now() WHERE id=$2 AND lease_owner=$3 AND state='running' AND lease_until>now()",[JSON.stringify(data),taskId,workerId]);if(r.rowCount!==1)throw new Error('LEASE_LOST');}
export async function complete(pool:PgPool,taskId:string,workerId:string,result:Record<string,unknown>){const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query("UPDATE tasks SET state='succeeded',result=$1::jsonb,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$2 AND lease_owner=$3 AND state='running' AND lease_until>now()",[JSON.stringify(result),taskId,workerId]);if(r.rowCount!==1)throw new Error('LEASE_LOST');await c.query("INSERT INTO audit_logs(actor,event,entity_type,entity_id,details) VALUES($1,'task.succeeded','task',$2,'{}'::jsonb)",[workerId,taskId]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function fail(pool:PgPool,task:{id:string;attempt:number;max_attempts:number},workerId:string,error:string){const c=await pool.connect();try{await c.query('BEGIN');const terminal=shouldDeadLetter(task.attempt,task.max_attempts);const delay=calculateRetryDelayMs(task.attempt,Math.floor(Math.random()*1000));const safeError=sanitizeQueueError(error);const updated=await c.query("UPDATE tasks SET state=$1,available_at=CASE WHEN $1='retry_wait' THEN now()+($2 * interval '1 millisecond') ELSE now() END,last_error=$3,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE id=$4 AND lease_owner=$5 AND state='running' AND lease_until>now()",[terminal?'dead_letter':'retry_wait',delay,safeError,task.id,workerId]);if(updated.rowCount!==1)throw new Error('LEASE_LOST');if(terminal)await c.query("INSERT INTO dead_letter_queue(task_id,attempts,error,failed_at) VALUES($1,$2,$3,now()) ON CONFLICT(task_id) DO UPDATE SET attempts=EXCLUDED.attempts,error=EXCLUDED.error,failed_at=now()",[task.id,task.attempt,safeError]);await c.query("INSERT INTO audit_logs(actor,event,entity_type,entity_id,details) VALUES($1,$2,'task',$3,$4::jsonb)",[workerId,terminal?'task.dead_letter':'task.retry_scheduled',task.id,JSON.stringify({delayMs:delay,error:safeError.slice(0,300)})]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}

export async function extendLease(pool:PgPool,taskId:string,workerId:string,leaseSeconds=90){
  const safeLeaseSeconds=validateWorkerLease(workerId,leaseSeconds);
  const r=await pool.query(
    "UPDATE tasks SET lease_until=now()+($1 * interval '1 second'),updated_at=now() WHERE id=$2 AND lease_owner=$3 AND state='running' AND lease_until>now()",
    [safeLeaseSeconds,taskId,workerId]
  );
  if(r.rowCount!==1)throw new Error('LEASE_LOST');
}
export async function recoverExpiredLeases(pool:PgPool,limit=100){
  if(!Number.isSafeInteger(limit)||limit<1)throw new Error('QUEUE_RECOVERY_LIMIT_INVALID');
  const batchLimit=Math.min(1000,limit);
  const tenantIds=await listTenantIdsForWorker(pool);
  let recovered=0,deadLettered=0;
  for(const tenantId of tenantIds){
    const result=await withTenant(pool,{tenantId},async client=>{
      const q=await client.query<{id:string;tenant_id:string;attempt:number;max_attempts:number;last_error:string|null;state:string}>(
        "WITH expired AS (SELECT tenant_id,id,attempt,max_attempts,last_error FROM tasks WHERE tenant_id=$2 AND state='running' AND lease_until<=now() ORDER BY lease_until ASC LIMIT $1 FOR UPDATE SKIP LOCKED), moved AS (UPDATE tasks t SET state=CASE WHEN e.attempt>=e.max_attempts THEN 'dead_letter' ELSE 'retry_wait' END,available_at=CASE WHEN e.attempt>=e.max_attempts THEN now() ELSE now()+((LEAST(3600,POWER(2,GREATEST(0,e.attempt-1)))::int) * interval '1 second') END,lease_owner=NULL,lease_until=NULL,last_error=COALESCE(e.last_error,'Worker lease expired.'),updated_at=now() FROM expired e WHERE t.tenant_id=e.tenant_id AND t.id=e.id RETURNING t.id,t.tenant_id,t.attempt,t.max_attempts,t.last_error,t.state) SELECT * FROM moved",
        [batchLimit,tenantId]
      );
      for(const task of q.rows){
        if(task.state==='dead_letter'){
          await client.query("INSERT INTO dead_letter_queue(tenant_id,task_id,attempts,error,failed_at) VALUES($1,$2,$3,$4,now()) ON CONFLICT(tenant_id,task_id) DO UPDATE SET attempts=EXCLUDED.attempts,error=EXCLUDED.error,failed_at=now()",
            [tenantId,task.id,task.attempt,task.last_error||'Worker lease expired.']);
        }
        await client.query("INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,'system:queue-reaper',$2,'task',$3,$4::jsonb)",
          [tenantId,task.state==='dead_letter'?'task.lease_expired_dead_letter':'task.lease_expired_retry',task.id,JSON.stringify({attempt:task.attempt,maxAttempts:task.max_attempts})]);
      }
      return {recovered:q.rows.length,deadLettered:q.rows.filter(task=>task.state==='dead_letter').length};
    });
    recovered+=result.recovered;deadLettered+=result.deadLettered;
  }
  return {recovered,deadLettered};
}
