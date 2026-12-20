import type {PgPool,QueueTask} from './postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {listTenantIdsForWorker} from '../db/postgres/tenantIdentity.ts';
import {normalizeQueueStatus,type QueueStatus} from './queueStatus.ts';
import {calculateRetryDelayMs,sanitizeQueueError,shouldDeadLetter} from './queueRetryPolicy.ts';

export interface BudgetRequest {
  tenantId:string;taskId?:string|null;idempotencyKey:string;
  estimatedCostMicros:number;estimatedTokens:number;
}
function assertNonNegativeSafeInteger(value:number,code:string):void{
  if(!Number.isSafeInteger(value)||value<0)throw new Error(code);
}
function parseBudgetDbInteger(value:string,code:string):bigint{
  if(typeof value!=='string'||!/^[0-9]+$/.test(value))throw new Error(code);
  try{return BigInt(value);}catch{throw new Error(code);}
}
function assertIdempotencyKey(value:string):void{
  if(typeof value!=='string'||value.length<8||value.length>200||!/^[a-zA-Z0-9:_-]+$/.test(value))
    throw new Error('BUDGET_IDEMPOTENCY_KEY_INVALID');
}

export async function reserveTenantBudget(pool:PgPool,input:BudgetRequest){
  assertIdempotencyKey(input.idempotencyKey);
  assertNonNegativeSafeInteger(input.estimatedCostMicros,'BUDGET_ESTIMATED_COST_INVALID');
  assertNonNegativeSafeInteger(input.estimatedTokens,'BUDGET_ESTIMATED_TOKENS_INVALID');
  if(input.taskId!==undefined&&input.taskId!==null&&(typeof input.taskId!=='string'||input.taskId.length>128))
    throw new Error('BUDGET_TASK_ID_INVALID');
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const tenant=await client.query<{daily_spend_cap_micros:string;daily_token_cap:string}>(
      'SELECT daily_spend_cap_micros,daily_token_cap FROM tenants WHERE id=$1 FOR UPDATE',[input.tenantId]
    );
    if(!tenant.rows[0])throw new Error('TENANT_NOT_FOUND');
    const existing=await client.query<{id:string;state:string;reserved_cost_micros:string;reserved_tokens:string;task_id:string|null}>(
      'SELECT id,state,reserved_cost_micros::text,reserved_tokens::text,task_id FROM budget_reservations WHERE tenant_id=$1 AND idempotency_key=$2 FOR UPDATE',
      [input.tenantId,input.idempotencyKey]
    );
    if(existing.rows[0]){
      const row=existing.rows[0];
      if(row.state!=='reserved')throw new Error('BUDGET_RESERVATION_ALREADY_USED');
      if(parseBudgetDbInteger(row.reserved_cost_micros,'BUDGET_RESERVATION_DATA_INVALID')!==BigInt(input.estimatedCostMicros)||
         parseBudgetDbInteger(row.reserved_tokens,'BUDGET_RESERVATION_DATA_INVALID')!==BigInt(input.estimatedTokens)||
         (row.task_id||null)!==(input.taskId||null))
        throw new Error('BUDGET_IDEMPOTENCY_KEY_CONFLICT');
      return {id:row.id,state:row.state};
    }
    const [spent,reserved]=await Promise.all([
      client.query<{cost:string;tokens:string}>(
        "SELECT COALESCE(sum(cost_micros),0)::text AS cost,COALESCE(sum(tokens_in+tokens_out),0)::text AS tokens FROM spend_ledger WHERE tenant_id=$1 AND recorded_at>=date_trunc('day',now()) AND status='settled'",
        [input.tenantId]),
      client.query<{cost:string;tokens:string}>(
        "SELECT COALESCE(sum(reserved_cost_micros),0)::text AS cost,COALESCE(sum(reserved_tokens),0)::text AS tokens FROM budget_reservations WHERE tenant_id=$1 AND created_at>=date_trunc('day',now()) AND state='reserved'",
        [input.tenantId])
    ]);
    const spend=parseBudgetDbInteger(spent.rows[0]?.cost||'0','BUDGET_SPEND_DATA_INVALID')+
      parseBudgetDbInteger(reserved.rows[0]?.cost||'0','BUDGET_RESERVATION_DATA_INVALID');
    const tokens=parseBudgetDbInteger(spent.rows[0]?.tokens||'0','BUDGET_SPEND_DATA_INVALID')+
      parseBudgetDbInteger(reserved.rows[0]?.tokens||'0','BUDGET_RESERVATION_DATA_INVALID');
    const spendCap=parseBudgetDbInteger(tenant.rows[0].daily_spend_cap_micros,'TENANT_BUDGET_CONFIG_INVALID');
    const tokenCap=parseBudgetDbInteger(tenant.rows[0].daily_token_cap,'TENANT_BUDGET_CONFIG_INVALID');
    if(spend+BigInt(input.estimatedCostMicros)>spendCap)
      throw new Error('TENANT_DAILY_SPEND_BUDGET_EXCEEDED');
    if(tokens+BigInt(input.estimatedTokens)>tokenCap)
      throw new Error('TENANT_DAILY_TOKEN_BUDGET_EXCEEDED');
    const result=await client.query(
      `INSERT INTO budget_reservations(tenant_id,task_id,idempotency_key,reserved_cost_micros,reserved_tokens)
       VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(tenant_id,idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key
       RETURNING id,state`,
      [input.tenantId,input.taskId||null,input.idempotencyKey,input.estimatedCostMicros,input.estimatedTokens]
    );
    if(result.rows[0]?.state!=='reserved')throw new Error('BUDGET_RESERVATION_ALREADY_USED');
    return result.rows[0];
  });
}

export async function settleTenantBudget(pool:PgPool,input:{
  tenantId:string;provider:string;model:string;idempotencyKey:string;
  tokensIn:number;tokensOut:number;costMicros:number;taskId?:string|null;
}){
  assertIdempotencyKey(input.idempotencyKey);
  for(const [value,code] of [[input.tokensIn,'BUDGET_TOKENS_IN_INVALID'],[input.tokensOut,'BUDGET_TOKENS_OUT_INVALID'],[input.costMicros,'BUDGET_SETTLED_COST_INVALID']] as const)
    assertNonNegativeSafeInteger(value,code);
  if(!input.provider||input.provider.length>80||!input.model||input.model.length>160)
    throw new Error('BUDGET_PROVIDER_METADATA_INVALID');
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const reservation=await client.query<{id:string;task_id:string|null}>(
      "UPDATE budget_reservations SET state='settled',updated_at=now() WHERE tenant_id=$1 AND idempotency_key=$2 AND state='reserved' RETURNING id,task_id",
      [input.tenantId,input.idempotencyKey]
    );
    if(reservation.rowCount!==1)throw new Error('BUDGET_RESERVATION_NOT_FOUND_OR_ALREADY_SETTLED');
    const reservedTaskId=reservation.rows[0]?.task_id??null;
    if(input.taskId!==undefined&&(input.taskId||null)!==reservedTaskId)
      throw new Error('BUDGET_RESERVATION_TASK_MISMATCH');
    const ledger=await client.query(
      `INSERT INTO spend_ledger(tenant_id,provider,model,task_id,idempotency_key,tokens_in,tokens_out,cost_micros,status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'settled')
       ON CONFLICT(tenant_id,idempotency_key) DO NOTHING
       RETURNING id`,
      [input.tenantId,input.provider,input.model,reservedTaskId,input.idempotencyKey,
       input.tokensIn,input.tokensOut,input.costMicros]
    );
    if(ledger.rowCount!==1)throw new Error('BUDGET_LEDGER_IDEMPOTENCY_CONFLICT');
  });
}

export async function releaseTenantBudget(pool:PgPool,tenantId:string,idempotencyKey:string){
  return withTenant(pool,{tenantId},async client=>{
    await client.query(
      "UPDATE budget_reservations SET state='released',updated_at=now() WHERE tenant_id=$1 AND idempotency_key=$2 AND state='reserved'",
      [tenantId,idempotencyKey]
    );
  });
}

export async function claimTenantTask(
  pool:PgPool,tenantId:string,workerId:string,leaseSeconds=90
):Promise<QueueTask|null>{
  if(typeof workerId!=='string'||!workerId.trim()||workerId.length>128||!Number.isSafeInteger(leaseSeconds)||leaseSeconds<1)throw new Error('WORKER_LEASE_INVALID');
  return withTenant(pool,{tenantId},async client=>{
    const tenant=await client.query<{max_concurrency:number}>(
      'SELECT max_concurrency FROM tenants WHERE id=$1 AND status=\'active\' FOR UPDATE',[tenantId]
    );
    if(!tenant.rows[0])return null;
    const active=await client.query<{count:string}>(
      "SELECT count(*)::text AS count FROM tasks WHERE tenant_id=$1 AND state='running'",
      [tenantId]
    );
    if(Number(active.rows[0]?.count||0)>=tenant.rows[0].max_concurrency)return null;
    const selected=await client.query<QueueTask>(
      `SELECT id,owner_id,department,kind,title,prompt,priority,attempt,max_attempts,checkpoint
       FROM tasks t
       WHERE t.tenant_id=$1 AND t.state IN ('queued','retry_wait') AND t.available_at<=now()
         AND NOT EXISTS (
           SELECT 1
           FROM jsonb_array_elements_text(COALESCE(t.checkpoint->'dependsOnTaskIds','[]'::jsonb)) dependency(task_id)
           LEFT JOIN tasks prerequisite
             ON prerequisite.tenant_id=t.tenant_id AND prerequisite.id::text=dependency.task_id
           WHERE prerequisite.id IS NULL OR prerequisite.state<>'succeeded'
         )
       ORDER BY t.priority DESC,t.created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [tenantId]
    );
    const task=selected.rows[0];
    if(!task)return null;
    const updated=await client.query(
      "UPDATE tasks SET state='running',lease_owner=$1,lease_until=now()+($2*interval '1 second'),attempt=attempt+1,updated_at=now() WHERE tenant_id=$3 AND id=$4 AND state IN ('queued','retry_wait')",
      [workerId,Math.max(15,Math.min(600,leaseSeconds)),tenantId,task.id]
    );
    if(updated.rowCount!==1)throw new Error('ATOMIC_CLAIM_LOST');
    await client.query("INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'task.claimed','task',$3,$4::jsonb)",[tenantId,workerId,task.id,JSON.stringify({attempt:task.attempt+1})]);
    return {...task,state:normalizeQueueStatus('running'),attempt:task.attempt+1};
  });
}

export async function completeTenantTask(
  pool:PgPool,tenantId:string,taskId:string,workerId:string,result:Record<string,unknown>
){
  return withTenant(pool,{tenantId},async client=>{
    const updated=await client.query(
      "UPDATE tasks SET state='succeeded',result=$1::jsonb,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$2 AND id=$3 AND lease_owner=$4 AND state='running' AND lease_until>now()",
      [JSON.stringify(result),tenantId,taskId,workerId]
    );
    if(updated.rowCount!==1)throw new Error('LEASE_LOST');
    await client.query(
      `UPDATE company_agent_runs SET status='succeeded',output=$1::jsonb,
       provider=COALESCE($2,provider),model=COALESCE($3,model),finished_at=now()
       WHERE tenant_id=$4 AND task_id=$5`,
      [JSON.stringify(result),typeof result.provider==='string'?result.provider:null,
       typeof result.model==='string'?result.model:null,tenantId,taskId]
    );
    await client.query(
      `UPDATE company_runs r SET status=CASE
       WHEN EXISTS(SELECT 1 FROM company_agent_runs a WHERE a.tenant_id=r.tenant_id AND a.company_run_id=r.id AND a.status IN ('failed','dead_letter')) THEN 'failed'
       WHEN NOT EXISTS(SELECT 1 FROM company_agent_runs a WHERE a.tenant_id=r.tenant_id AND a.company_run_id=r.id AND a.status NOT IN ('succeeded')) THEN 'completed'
       ELSE 'running' END,updated_at=now()
       WHERE r.tenant_id=$1 AND r.id=(SELECT company_run_id FROM company_agent_runs WHERE tenant_id=$1 AND task_id=$2 LIMIT 1)`,
      [tenantId,taskId]
    );
    await client.query("INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'task.succeeded','task',$3,$4::jsonb)",
      [tenantId,workerId,taskId,JSON.stringify({provider:typeof result.provider==='string'?result.provider:undefined,model:typeof result.model==='string'?result.model:undefined})]);
  });
}

async function deadLetterBlockedDependents(client:import('./postgresQueue.ts').PgClient,tenantId:string,failedTaskId:string,workerId:string){
  const blocked=await client.query<{id:string}>(
    `WITH RECURSIVE blocked_dependents(id) AS (
       SELECT t.id FROM tasks t
       CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(t.checkpoint->'dependsOnTaskIds','[]'::jsonb)) dependency(task_id)
       WHERE t.tenant_id=$1 AND dependency.task_id=$2 AND t.state IN ('queued','retry_wait')
       UNION
       SELECT t.id FROM tasks t
       CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(t.checkpoint->'dependsOnTaskIds','[]'::jsonb)) dependency(task_id)
       JOIN blocked_dependents blocked ON dependency.task_id=blocked.id::text
       WHERE t.tenant_id=$1 AND t.state IN ('queued','retry_wait')
     ), moved AS (
       UPDATE tasks t SET state='dead_letter',last_error='DEPENDENCY_FAILED',
         lease_owner=NULL,lease_until=NULL,updated_at=now()
       FROM blocked_dependents blocked
       WHERE t.tenant_id=$1 AND t.id=blocked.id AND t.state IN ('queued','retry_wait')
       RETURNING t.id
     ) SELECT id FROM moved`,
    [tenantId,failedTaskId]
  );
  for(const dependent of blocked.rows){
    await client.query(
      `UPDATE company_agent_runs SET status='dead_letter',error='DEPENDENCY_FAILED',finished_at=now()
       WHERE tenant_id=$1 AND task_id=$2`,
      [tenantId,dependent.id]
    );
    await client.query(
      `UPDATE company_runs SET status='failed',updated_at=now()
       WHERE tenant_id=$1 AND id=(SELECT company_run_id FROM company_agent_runs WHERE tenant_id=$1 AND task_id=$2 LIMIT 1)`,
      [tenantId,dependent.id]
    );
    await client.query(
      "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'task.dependency_failed','task',$3,$4::jsonb)",
      [tenantId,workerId,dependent.id,JSON.stringify({failedPrerequisiteTaskId:failedTaskId})]
    );
  }
}

export async function failTenantTask(
  pool:PgPool,tenantId:string,task:QueueTask,workerId:string,error:string
){
  return withTenant(pool,{tenantId},async client=>{
    const dead=shouldDeadLetter(task.attempt,task.max_attempts);
    const delayMs=calculateRetryDelayMs(task.attempt,Math.floor(Math.random()*1000));
    const safeError=sanitizeQueueError(error);
    const updated=await client.query(
      "UPDATE tasks SET state=$1,available_at=CASE WHEN $1='retry_wait' THEN now()+($2*interval '1 millisecond') ELSE now() END,last_error=$3,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$4 AND id=$5 AND lease_owner=$6 AND state='running' AND lease_until>now()",
      [dead?'dead_letter':'retry_wait',delayMs,safeError,tenantId,task.id,workerId]
    );
    if(updated.rowCount!==1)throw new Error('LEASE_LOST');
    await client.query(
      `UPDATE company_agent_runs SET status=CASE WHEN $1 THEN 'dead_letter' ELSE 'retry_wait' END,
       attempt=$2,error=$3,finished_at=CASE WHEN $1 THEN now() ELSE NULL END
       WHERE tenant_id=$4 AND task_id=$5`,
      [dead,task.attempt,safeError,tenantId,task.id]
    );
    await client.query(
      `UPDATE company_runs SET status=CASE WHEN $1 THEN 'failed' ELSE 'running' END,updated_at=now()
       WHERE tenant_id=$2 AND id=(SELECT company_run_id FROM company_agent_runs WHERE tenant_id=$2 AND task_id=$3 LIMIT 1)`,
      [dead,tenantId,task.id]
    );
    if(dead){
      await client.query(
        "INSERT INTO dead_letter_queue(tenant_id,task_id,attempts,error) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,task_id) DO UPDATE SET attempts=EXCLUDED.attempts,error=EXCLUDED.error,failed_at=now()",
        [tenantId,task.id,task.attempt,safeError]
      );
    }
    if(dead)await deadLetterBlockedDependents(client,tenantId,task.id,workerId);
    await client.query("INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,$3,'task',$4,$5::jsonb)",
      [tenantId,workerId,dead?'task.dead_letter':'task.retry_scheduled',task.id,JSON.stringify({attempt:task.attempt,delayMs,error:safeError})]);
  });
}

export async function providerCircuitAllows(pool:PgPool,tenantId:string,provider:string):Promise<boolean>{
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query<{state:string;opened_until:string|null;probe_inflight:boolean}>(
      'SELECT state,opened_until,probe_inflight FROM provider_circuit_breakers WHERE tenant_id=$1 AND provider=$2 FOR UPDATE',
      [tenantId,provider]
    );
    if(!r.rows[0]||r.rows[0].state==='closed')return true;
    if(r.rows[0].state==='open'&&r.rows[0].opened_until&&Date.parse(r.rows[0].opened_until)<=Date.now()){
      await client.query(
        "UPDATE provider_circuit_breakers SET state='half_open',probe_inflight=true,updated_at=now() WHERE tenant_id=$1 AND provider=$2",
        [tenantId,provider]
      );
      return true;
    }
    if(r.rows[0].state==='half_open'&&!r.rows[0].probe_inflight){
      await client.query(
        "UPDATE provider_circuit_breakers SET probe_inflight=true,updated_at=now() WHERE tenant_id=$1 AND provider=$2",
        [tenantId,provider]
      );
      return true;
    }
    return false;
  });
}

export async function recordProviderOutcome(
  pool:PgPool,tenantId:string,provider:string,success:boolean,error?:string
){
  return withTenant(pool,{tenantId},async client=>{
    if(success){
      await client.query(
        "INSERT INTO provider_circuit_breakers(tenant_id,provider,state,failure_count,probe_inflight,opened_until) VALUES($1,$2,'closed',0,false,NULL) ON CONFLICT(tenant_id,provider) DO UPDATE SET state='closed',failure_count=0,probe_inflight=false,opened_until=NULL,last_error=NULL,updated_at=now()",
        [tenantId,provider]
      );
    }else{
      await client.query(
        `INSERT INTO provider_circuit_breakers(tenant_id,provider,state,failure_count,probe_inflight,opened_until,last_error)
         VALUES($1,$2,'closed',1,false,NULL,$3)
         ON CONFLICT(tenant_id,provider) DO UPDATE SET
           failure_count=provider_circuit_breakers.failure_count+1,
           probe_inflight=false,
           state=CASE WHEN provider_circuit_breakers.state='half_open' OR provider_circuit_breakers.failure_count+1>=5 THEN 'open' ELSE provider_circuit_breakers.state END,
           opened_until=CASE WHEN provider_circuit_breakers.state='half_open' OR provider_circuit_breakers.failure_count+1>=5 THEN now()+interval '60 seconds' ELSE provider_circuit_breakers.opened_until END,
           last_error=EXCLUDED.last_error,updated_at=now()`,
        [tenantId,provider,sanitizeQueueError(error||'provider failure')]
      );
    }
  });
}

export async function recoverTenantLeases(pool:PgPool,tenantId:string,limit=100){
  if(!Number.isSafeInteger(limit)||limit<1)throw new Error('QUEUE_RECOVERY_LIMIT_INVALID');
  return withTenant(pool,{tenantId},async client=>{
    const result=await client.query<{id:string;attempt:number;max_attempts:number;state:string}>(
      `WITH expired AS (
         SELECT id,attempt,max_attempts FROM tasks
         WHERE tenant_id=$1 AND state='running' AND lease_until<=now()
         ORDER BY lease_until ASC LIMIT $2 FOR UPDATE SKIP LOCKED
       )
       UPDATE tasks t SET
         state=CASE WHEN e.attempt>=e.max_attempts THEN 'dead_letter' ELSE 'retry_wait' END,
         available_at=CASE WHEN e.attempt>=e.max_attempts THEN now()
           ELSE now()+(LEAST(3600,POWER(2,GREATEST(0,e.attempt-1)))::int*interval '1 second') END,
         lease_owner=NULL,lease_until=NULL,last_error='Worker lease expired.',updated_at=now()
       FROM expired e
       WHERE t.tenant_id=$1 AND t.id=e.id
       RETURNING t.id,t.attempt,t.max_attempts,t.state`,
      [tenantId,Math.max(1,Math.min(1000,limit))]
    );
    for(const task of result.rows){
      await client.query(
        "UPDATE company_agent_runs SET status=CASE WHEN $1='dead_letter' THEN 'dead_letter' ELSE 'retry_wait' END,error='Worker lease expired.',finished_at=CASE WHEN $1='dead_letter' THEN now() ELSE NULL END WHERE tenant_id=$2 AND task_id=$3",
        [task.state,tenantId,task.id]
      );
      await client.query(
        `UPDATE company_runs r SET status=CASE
         WHEN EXISTS(SELECT 1 FROM company_agent_runs a WHERE a.tenant_id=r.tenant_id AND a.company_run_id=r.id AND a.status IN ('failed','dead_letter')) THEN 'failed'
         WHEN NOT EXISTS(SELECT 1 FROM company_agent_runs a WHERE a.tenant_id=r.tenant_id AND a.company_run_id=r.id AND a.status NOT IN ('succeeded')) THEN 'completed'
         ELSE 'running' END,updated_at=now()
         WHERE r.tenant_id=$1 AND r.id=(SELECT company_run_id FROM company_agent_runs WHERE tenant_id=$1 AND task_id=$2 LIMIT 1)`,
        [tenantId,task.id]
      );
      if(task.state==='dead_letter'){
        await client.query(
          "INSERT INTO dead_letter_queue(tenant_id,task_id,attempts,error) VALUES($1,$2,$3,'Worker lease expired.') ON CONFLICT(tenant_id,task_id) DO UPDATE SET attempts=EXCLUDED.attempts,error=EXCLUDED.error,failed_at=now()",
          [tenantId,task.id,task.attempt]
        );
      }
      if(task.state==='dead_letter')await deadLetterBlockedDependents(client,tenantId,task.id,'system:queue-reaper');
      await client.query(
        "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,'system:queue-reaper',$2,'task',$3,$4::jsonb)",
        [tenantId,task.state==='dead_letter'?'task.lease_expired_dead_letter':'task.lease_expired_retry',task.id,JSON.stringify({attempt:task.attempt,maxAttempts:task.max_attempts})]
      );
    }
    return {recovered:result.rows.length,deadLettered:result.rows.filter(x=>x.state==='dead_letter').length};
  });
}

/** In-process round-robin scheduler; each tenant claim is still RLS-scoped.
 * A persistent worker process should retain this instance between polls.
 */
export function createFairTenantScheduler(pool:PgPool,workerId:string){
  let cursor=0;
  let tenants:string[]=[];
  let refreshedAt=0;
  return async function claimNext(leaseSeconds=90):Promise<{tenantId:string;task:QueueTask}|null>{
    if(Date.now()-refreshedAt>30000){
      tenants=await listTenantIdsForWorker(pool);
      refreshedAt=Date.now();
    }
    if(!tenants.length)return null;
    for(let offset=0;offset<tenants.length;offset++){
      const index=(cursor+offset)%tenants.length;
      const tenantId=tenants[index];
      const task=await claimTenantTask(pool,tenantId,workerId,leaseSeconds);
      if(task){cursor=(index+1)%tenants.length;return {tenantId,task};}
    }
    cursor=(cursor+1)%tenants.length;
    return null;
  };
}

export async function checkpointTenantTask(
  pool:PgPool,tenantId:string,taskId:string,workerId:string,data:Record<string,unknown>
){
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query(
      "UPDATE tasks SET checkpoint=$1::jsonb,updated_at=now() WHERE tenant_id=$2 AND id=$3 AND lease_owner=$4 AND state='running' AND lease_until>now()",
      [JSON.stringify(data),tenantId,taskId,workerId]
    );
    if(r.rowCount!==1)throw new Error('LEASE_LOST');
  });
}
export async function extendTenantLease(
  pool:PgPool,tenantId:string,taskId:string,workerId:string,leaseSeconds=90
){
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query(
      "UPDATE tasks SET lease_until=now()+($1*interval '1 second'),updated_at=now() WHERE tenant_id=$2 AND id=$3 AND lease_owner=$4 AND state='running' AND lease_until>now()",
      [Math.max(15,Math.min(600,leaseSeconds)),tenantId,taskId,workerId]
    );
    if(r.rowCount!==1)throw new Error('LEASE_LOST');
  });
}
