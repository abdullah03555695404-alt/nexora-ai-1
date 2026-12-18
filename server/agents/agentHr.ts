import { randomUUID } from 'node:crypto';
import { streamProviderReply } from '../ai/providerRegistry.ts';
import { getPostgresPool } from '../db/postgres/pool.ts';
import { resolveTenantIdForOwner } from '../db/postgres/tenantIdentity.ts';
import { withTenant } from '../db/postgres/tenant.ts';
import type { QueueTask, PgPool } from './postgresQueue.ts';
import { DEFAULT_AGENT_POLICY, ROLE_SYSTEM_PROMPTS, type AgentRole, type TaskKind } from './agentTypes.ts';

const roleFor:Record<TaskKind,AgentRole>={
  research:'researcher',code:'coder',image:'image',website:'website',app:'app'
};
const departmentFor:Record<TaskKind,string>={
  research:'research',code:'planning',image:'image',website:'website',app:'app'
};
const workerId=()=>`nexora-hr-${process.pid}`;

async function context(ownerId:string){
  const pool=await getPostgresPool();
  const tenantId=await resolveTenantIdForOwner(pool,ownerId);
  return {pool,tenantId};
}
function mapTask(row:any){
  return {
    id:String(row.id),ownerId:String(row.owner_id),kind:row.kind,title:row.title,
    prompt:row.prompt,status:row.state==='succeeded'?'completed':row.state,
    assignedRole:row.assigned_agent_id?null:roleFor[row.kind as TaskKind]||null,
    attempts:Number(row.attempt),maxAttempts:Number(row.max_attempts),
    priority:Number(row.priority),payload:row.checkpoint||{},result:row.result?JSON.stringify(row.result):null,
    error:row.last_error||null,createdAt:Date.parse(row.created_at),updatedAt:Date.parse(row.updated_at)
  };
}
export async function createTask(input:{
  ownerId:string;kind:TaskKind;title:string;prompt:string;
  priority?:number;payload?:Record<string,unknown>;maxAttempts:number
}){
  const {pool,tenantId}=await context(input.ownerId);
  const idempotencyKey=randomUUID();
  return withTenant(pool,{tenantId},async client=>{
    const usage=await client.query<{count:string}>(
      "SELECT count(*)::text AS count FROM tasks WHERE tenant_id=$1 AND owner_id=$2 AND created_at >= date_trunc('day',now())",
      [tenantId,input.ownerId]
    );
    if(Number(usage.rows[0]?.count||0)>=DEFAULT_AGENT_POLICY.dailyTaskBudget)
      throw new Error('DAILY_TENANT_TASK_BUDGET_REACHED');
    const result=await client.query(
      `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,priority,max_attempts,idempotency_key,checkpoint)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
      [tenantId,input.ownerId,departmentFor[input.kind],input.kind,
       input.title.slice(0,160),input.prompt.trim(),Math.max(0,Math.min(100,input.priority||0)),
       Math.max(1,Math.min(8,input.maxAttempts)),idempotencyKey,
       JSON.stringify(input.payload||{})]
    );
    return mapTask(result.rows[0]);
  });
}
export async function listTasks(ownerId:string,limit=30){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const result=await client.query(
      'SELECT * FROM tasks WHERE tenant_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT $3',
      [tenantId,ownerId,Math.max(1,Math.min(100,limit))]
    );
    return result.rows.map(mapTask);
  });
}
export async function getTask(id:string,ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const result=await client.query(
      'SELECT * FROM tasks WHERE tenant_id=$1 AND owner_id=$2 AND id=$3',
      [tenantId,ownerId,id]
    );
    return result.rows[0]?mapTask(result.rows[0]):null;
  });
}
export async function dailyCount(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query<{count:string}>(
      "SELECT count(*)::text AS count FROM tasks WHERE tenant_id=$1 AND owner_id=$2 AND created_at>=date_trunc('day',now())",
      [tenantId,ownerId]
    );
    return Number(r.rows[0]?.count||0);
  });
}
export async function queueSnapshot(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query<{state:string;count:string}>(
      'SELECT state,count(*)::text AS count FROM tasks WHERE tenant_id=$1 GROUP BY state',
      [tenantId]
    );
    return Object.fromEntries(r.rows.map(x=>[x.state,Number(x.count)]));
  });
}
export async function eventList(ownerId:string,taskId?:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const r=taskId
      ? await client.query('SELECT * FROM audit_logs WHERE tenant_id=$1 AND entity_type=\'task\' AND entity_id=$2 ORDER BY created_at DESC LIMIT 100',[tenantId,taskId])
      : await client.query('SELECT * FROM audit_logs WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100',[tenantId]);
    return r.rows;
  });
}
export async function metrics(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query('SELECT provider,model,capability,sum(requests)::bigint AS requests,sum(tokens_in)::bigint AS tokens_in,sum(tokens_out)::bigint AS tokens_out,sum(cost_micros)::bigint AS cost_micros FROM provider_usage WHERE tenant_id=$1 GROUP BY provider,model,capability ORDER BY capability,provider',[tenantId]);
    return r.rows;
  });
}
export async function workerList(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query('SELECT worker_id,state,heartbeat_at,lease_until,metadata FROM worker_leases WHERE tenant_id=$1 ORDER BY worker_id',[tenantId]);
    return r.rows;
  });
}
export async function audit(ownerId:string,event:string,details:Record<string,unknown>={}){
  const {pool,tenantId}=await context(ownerId);
  await withTenant(pool,{tenantId},async client=>{
    await client.query(
      "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,$3,'system',$2,$4::jsonb)",
      [tenantId,ownerId,event,JSON.stringify(details)]
    );
  });
}
export async function hrStatus(ownerId:string){
  const queue=await queueSnapshot(ownerId);
  return {
    queue,policy:DEFAULT_AGENT_POLICY,
    scaling:(queue.queued||0)>=DEFAULT_AGENT_POLICY.backlogScaleThreshold?'scale_requested':'within_capacity',
    execution:'PostgreSQL-backed request-driven dispatch; continuous runtime requires a persistent worker host.'
  };
}

async function claimForTenant(pool:PgPool,tenantId:string,owner:string):Promise<QueueTask|null>{
  return withTenant(pool,{tenantId},async client=>{
    // Serialize tenant capacity decisions, then claim with SKIP LOCKED.
    const cap=await client.query<{max_concurrency:number}>(
      'SELECT max_concurrency FROM tenants WHERE id=$1 FOR UPDATE',[tenantId]
    );
    const max=Number(cap.rows[0]?.max_concurrency||1);
    const active=await client.query<{count:string}>(
      "SELECT count(*)::text AS count FROM tasks WHERE tenant_id=$1 AND state IN ('leased','running')",[tenantId]
    );
    if(Number(active.rows[0]?.count||0)>=max)return null;
    const selected=await client.query<QueueTask>(
      "SELECT id,owner_id,department,kind,title,prompt,priority,attempt,max_attempts,checkpoint FROM tasks WHERE tenant_id=$1 AND owner_id=$2 AND state IN ('queued','retry_wait') AND available_at<=now() ORDER BY priority DESC,created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED",
      [tenantId,owner]
    );
    const task=selected.rows[0];
    if(!task)return null;
    await client.query(
      "UPDATE tasks SET state='leased',lease_owner=$1,lease_until=now()+interval '120 seconds',attempt=attempt+1,updated_at=now() WHERE tenant_id=$2 AND id=$3",
      [workerId(),tenantId,task.id]
    );
    return {...task,attempt:task.attempt+1};
  });
}
export async function dispatch(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  let completed=0;
  for(let i=0;i<DEFAULT_AGENT_POLICY.maxTasksPerDispatch;i++){
    const task=await claimForTenant(pool,tenantId,ownerId);
    if(!task)break;
    const role=roleFor[task.kind as TaskKind];
    try{
      const reply=await streamProviderReply({
        provider:'auto',
        systemInstruction:ROLE_SYSTEM_PROMPTS[role]+'\\nReturn structured actionable output. Never claim external actions completed.',
        turns:[{role:'user',text:task.prompt}],
        allowFailover:true,onChunk:()=>{}
      });
      await withTenant(pool,{tenantId},async client=>{
        const result=await client.query(
          "UPDATE tasks SET state='succeeded',result=$1::jsonb,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$2 AND id=$3 AND lease_owner=$4 AND state='leased' AND lease_until>now()",
          [JSON.stringify({role,provider:reply.provider,model:reply.model,output:reply.fullText,failoverUsed:reply.failoverUsed}),tenantId,task.id,workerId()]
        );
        if(result.rowCount!==1)throw new Error('LEASE_LOST');
        await client.query(
          "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'task.succeeded','task',$3,'{}'::jsonb)",
          [tenantId,workerId(),task.id]
        );
        await client.query(
          "INSERT INTO provider_usage(tenant_id,provider,model,capability,department,requests) VALUES($1,$2,$3,$4,$5,1)",
          [tenantId,reply.provider,reply.model,task.kind,task.department]
        );
      });
      completed++;
    }catch(error){
      await withTenant(pool,{tenantId},async client=>{
        const message=(error instanceof Error?error.message:String(error)).slice(0,1500);
        const dead=task.attempt+1>=task.max_attempts;
        const retryAt=Math.min(3600000,1000*2**Math.max(0,task.attempt));
        const r=await client.query(
          "UPDATE tasks SET state=$1,available_at=CASE WHEN $1='retry_wait' THEN now()+($2*interval '1 millisecond') ELSE now() END,last_error=$3,lease_owner=NULL,lease_until=NULL,updated_at=now() WHERE tenant_id=$4 AND id=$5 AND lease_owner=$6 AND state='leased'",
          [dead?'dead_letter':'retry_wait',retryAt,message,tenantId,task.id,workerId()]
        );
        if(r.rowCount===1&&dead){
          await client.query(
            "INSERT INTO dead_letter_queue(tenant_id,task_id,attempts,error) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,task_id) DO UPDATE SET attempts=EXCLUDED.attempts,error=EXCLUDED.error,failed_at=now()",
            [tenantId,task.id,task.attempt+1,message]
          );
        }
      });
    }
  }
  return {started:completed,queue:await queueSnapshot(ownerId),tenantId};
}
