import { randomUUID } from 'node:crypto';
import { streamProviderReply } from '../ai/providerRegistry.ts';
import { getPostgresPool } from '../db/postgres/pool.ts';
import { resolveTenantIdForOwner } from '../db/postgres/tenantIdentity.ts';
import { withTenant } from '../db/postgres/tenant.ts';
import {claimTenantTask} from './tenantQueue.ts';
import {processOneFairTenantTask} from '../workers/queueWorker.ts';
import {createTaskHandlers} from '../workers/taskHandlers.ts';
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
    assignedRole:row.checkpoint&&typeof row.checkpoint==='object'&&typeof row.checkpoint.assignedRole==='string'?row.checkpoint.assignedRole:(row.assigned_agent_id?null:roleFor[row.kind as TaskKind]||null),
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
export async function budgetSnapshot(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  return withTenant(pool,{tenantId},async client=>{
    const tenant=await client.query<{daily_spend_cap_micros:string;daily_token_cap:string}>(
      'SELECT daily_spend_cap_micros,daily_token_cap FROM tenants WHERE id=$1',[tenantId]
    );
    if(!tenant.rows[0])throw new Error('TENANT_NOT_FOUND');
    const [spent,reserved]=await Promise.all([
      client.query<{cost:string;tokens:string}>(
        "SELECT COALESCE(sum(cost_micros),0)::text AS cost,COALESCE(sum(tokens_in+tokens_out),0)::text AS tokens FROM spend_ledger WHERE tenant_id=$1 AND recorded_at>=date_trunc('day',now()) AND status='settled'",
        [tenantId]
      ),
      client.query<{cost:string;tokens:string}>(
        "SELECT COALESCE(sum(reserved_cost_micros),0)::text AS cost,COALESCE(sum(reserved_tokens),0)::text AS tokens FROM budget_reservations WHERE tenant_id=$1 AND created_at>=date_trunc('day',now()) AND state='reserved'",
        [tenantId]
      )
    ]);
    const spendCap=Number(tenant.rows[0].daily_spend_cap_micros);
    const tokenCap=Number(tenant.rows[0].daily_token_cap);
    const spentCost=Number(spent.rows[0]?.cost||0);
    const spentTokens=Number(spent.rows[0]?.tokens||0);
    const reservedCost=Number(reserved.rows[0]?.cost||0);
    const reservedTokens=Number(reserved.rows[0]?.tokens||0);
    return {
      dailySpendCapMicros:spendCap,spentCostMicros:spentCost,reservedCostMicros:reservedCost,
      remainingSpendMicros:Math.max(0,spendCap-spentCost-reservedCost),
      dailyTokenCap:tokenCap,usedTokens:spentTokens,reservedTokens,
      remainingTokens:Math.max(0,tokenCap-spentTokens-reservedTokens)
    };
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
export interface WorkerScalingInput {
  backlog:number;
  activeWorkers:number;
  maxWorkers:number;
  tasksPerWorker:number;
  humanApprovalGranted?:boolean;
}
export function calculateWorkerScalingPlan(input:WorkerScalingInput){
  for(const [value,code] of [
    [input.backlog,'WORKER_BACKLOG_INVALID'],
    [input.activeWorkers,'WORKER_ACTIVE_COUNT_INVALID'],
    [input.maxWorkers,'WORKER_MAX_REPLICAS_INVALID'],
    [input.tasksPerWorker,'WORKER_BACKLOG_THRESHOLD_INVALID']
  ] as const){
    if(!Number.isSafeInteger(value)||value<0)throw new Error(code);
  }
  if(input.maxWorkers<1||input.maxWorkers>64||input.tasksPerWorker<1)
    throw new Error('WORKER_SCALING_POLICY_INVALID');
  const activeWorkers=Math.min(input.activeWorkers,input.maxWorkers);
  const desiredWorkers=Math.min(input.maxWorkers,Math.max(1,Math.ceil(input.backlog/input.tasksPerWorker)));
  const scaleRequested=input.backlog>=input.tasksPerWorker&&desiredWorkers>activeWorkers;
  const approved=scaleRequested&&input.humanApprovalGranted===true;
  return {
    backlog:input.backlog,activeWorkers,maxWorkers:input.maxWorkers,desiredWorkers,
    additionalWorkers:scaleRequested?desiredWorkers-activeWorkers:0,
    scaleRequested,requiresHumanApproval:scaleRequested&&!approved,
    status:!scaleRequested?'within_capacity' as const:approved?'approved_for_host_action' as const:'approval_required' as const
  };
}
export async function hrStatus(ownerId:string){
  const queue=await queueSnapshot(ownerId);
  const workers=await workerList(ownerId);
  const activeWorkers=workers.filter(worker=>worker.state==='running'&&
    Date.parse(String(worker.heartbeat_at||''))>=Date.now()-90_000).length;
  const rawMax=Number(process.env.NEXORA_WORKER_MAX_REPLICAS||4);
  if(!Number.isSafeInteger(rawMax)||rawMax<1||rawMax>64)
    throw new Error('NEXORA_WORKER_MAX_REPLICAS must be an integer from 1 to 64.');
  const backlog=Number(queue.queued||0)+Number(queue.pending||0)+Number(queue.retry_wait||0);
  const scalingTelemetry=calculateWorkerScalingPlan({
    backlog,activeWorkers,maxWorkers:rawMax,
    tasksPerWorker:Math.max(1,DEFAULT_AGENT_POLICY.backlogScaleThreshold),
    humanApprovalGranted:false
  });
  return {
    queue,policy:DEFAULT_AGENT_POLICY,
    scaling:scalingTelemetry.scaleRequested?'scale_requested':'within_capacity',
    scalingTelemetry,
    execution:'PostgreSQL-backed request-driven dispatch; host replica changes require human approval and a persistent worker host.'
  };
}

export async function dispatch(ownerId:string){
  const {pool,tenantId}=await context(ownerId);
  const controller=new AbortController();
  const claimNext=async()=>{
    const task=await claimTenantTask(pool,tenantId,workerId(),120);
    return task?{tenantId,task}:null;
  };
  const started=await processOneFairTenantTask(
    pool,createTaskHandlers(),
    {workerId:workerId(),leaseSeconds:120,heartbeatMs:30000},
    claimNext,controller.signal
  );
  return {started:started?1:0,queue:await queueSnapshot(ownerId),tenantId};
}
