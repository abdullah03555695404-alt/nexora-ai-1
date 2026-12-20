import {randomUUID} from 'node:crypto';
import {streamProviderReply} from '../ai/providerRegistry.ts';
import type {PgPool} from './postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';

export type SpecialistKey='text'|'image'|'audio'|'video'|'publishing'|'qa';
export interface PlannedSpecialistTask {
  specialist:SpecialistKey;
  kind:'research'|'writing'|'code'|'website'|'app'|'image'|'audio'|'video'|'publish'|'qa';
  title:string;
  prompt:string;
  dependsOn:number[];
}
const allowedSpecialists=new Set<SpecialistKey>(['text','image','audio','video','publishing','qa']);
const allowedKinds=new Set(['research','writing','code','website','app','image','audio','video','publish','qa']);
const specialistFor:Record<string,SpecialistKey>={
  research:'text',writing:'text',code:'text',website:'text',app:'text',
  image:'image',audio:'audio',video:'video',publish:'publishing',qa:'qa'
};
function parsePlan(raw:string):PlannedSpecialistTask[]{
  const cleaned=raw.trim().replace(/^\u0060{3}(?:json)?\s*/i,'').replace(/\s*\u0060{3}$/,'');
  let parsed:unknown;
  try{parsed=JSON.parse(cleaned);}catch{throw new Error('ORCHESTRATOR_PLAN_INVALID');}
  const items=Array.isArray(parsed)?parsed:(parsed&&typeof parsed==='object'?(parsed as Record<string,unknown>).tasks:undefined);
  if(!Array.isArray(items)||items.length<1||items.length>12)throw new Error('ORCHESTRATOR_PLAN_INVALID');
  return items.map((item:any,index:number)=>{
    const kind=String(item?.kind||'');
    const specialist=String(item?.specialist||specialistFor[kind]||'');
    const title=String(item?.title||'').trim();
    const prompt=String(item?.prompt||'').trim();
    const rawDependencies=item?.dependsOn??[];
    if(!Array.isArray(rawDependencies)||rawDependencies.some((n:unknown)=>!Number.isSafeInteger(n)||Number(n)<0||Number(n)>=index)||
       new Set(rawDependencies).size!==rawDependencies.length)
      throw new Error('ORCHESTRATOR_DEPENDENCY_INVALID');
    const dependsOn=rawDependencies as number[];
    if(!allowedKinds.has(kind)||!allowedSpecialists.has(specialist as SpecialistKey)||!title||!prompt||prompt.length>12000)
      throw new Error('ORCHESTRATOR_PLAN_ITEM_INVALID');
    if(specialistFor[kind]!==specialist)throw new Error('ORCHESTRATOR_SPECIALIST_KIND_MISMATCH');
    return {specialist:specialist as SpecialistKey,kind:kind as PlannedSpecialistTask['kind'],
      title:title.slice(0,160),prompt,dependsOn};
  });
}

export type CompanyGoalPlanner=(goal:string)=>Promise<{fullText:string;provider:string;model:string}>;
const defaultCompanyGoalPlanner:CompanyGoalPlanner=async goal=>{
  if(process.env.NEXORA_GEMINI_FREE_TIER_CONFIRMED!=='true')
    throw new Error('GEMINI_FREE_TIER_NOT_CONFIRMED; orchestration provider execution is disabled to prevent unapproved charges.');
  const reply=await streamProviderReply({
    provider:'gemini',allowFailover:false,
    systemInstruction:[
      'You are NEXORA AI company orchestrator.',
      'Return JSON only: {"tasks":[{"specialist":"text|image|audio|video|publishing|qa","kind":"research|writing|code|website|app|image|audio|video|publish|qa","title":"...","prompt":"...","dependsOn":[]}]}',
      'Create the smallest useful dependency-aware plan, maximum 12 tasks.',
      'Never claim a provider integration exists. If a task requires an external connector, assign the correct specialist and state the dependency in prompt.',
      'Include QA when output needs validation. Do not publish without explicit user approval.'
    ].join(' '),
    turns:[{role:'user',text:goal}],onChunk:()=>{}
  });
  return {fullText:reply.fullText,provider:reply.provider,model:reply.model};
};
export async function orchestrateCompanyGoal(pool:PgPool,input:{
  tenantId:string;ownerId:string;goal:string;idempotencyKey?:string;
},planner:CompanyGoalPlanner=defaultCompanyGoalPlanner){
  const goal=input.goal.trim();
  if(!goal||goal.length>20000)throw new Error('GOAL_MUST_BE_1_TO_20000_CHARACTERS');
  const idempotencyKey=input.idempotencyKey===undefined?randomUUID():input.idempotencyKey.trim();
  if(!/^[A-Za-z0-9:_-]{8,200}$/.test(idempotencyKey))throw new Error('COMPANY_RUN_IDEMPOTENCY_KEY_INVALID');
  const existing=await withTenant(pool,{tenantId:input.tenantId},async client=>{
    const result=await client.query<{id:string;status:string;plan:unknown}>(
      'SELECT id,status,plan FROM company_runs WHERE tenant_id=$1 AND idempotency_key=$2',
      [input.tenantId,idempotencyKey]
    );
    return result.rows[0]||null;
  });
  if(existing)return {runId:existing.id,status:existing.status,plan:existing.plan,created:false};
  const planReply=await planner(goal);
  const plan=parsePlan(planReply.fullText);
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const existing=await client.query<{id:string;status:string;plan:unknown}>(
      'SELECT id,status,plan FROM company_runs WHERE tenant_id=$1 AND idempotency_key=$2',
      [input.tenantId,idempotencyKey]
    );
    if(existing.rows[0])return {runId:existing.rows[0].id,status:existing.rows[0].status,
      plan:existing.rows[0].plan,created:false};
    const run=await client.query<{id:string}>(
      'INSERT INTO company_runs(tenant_id,owner_id,goal,status,plan,idempotency_key) VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING id',
      [input.tenantId,input.ownerId,goal,'queued',JSON.stringify(plan),idempotencyKey]
    );
    const runId=run.rows[0].id;
    const taskIds:string[]=[];
    for(const [index,item] of plan.entries()){
      const dependsOnTaskIds=item.dependsOn.map(dependencyIndex=>taskIds[dependencyIndex]);
      const task=await client.query<{id:string}>(
        `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,priority,max_attempts,idempotency_key,checkpoint)
         VALUES($1,$2,$3,$4,$5,$6,$7,3,$8,$9::jsonb) RETURNING id`,
        [input.tenantId,input.ownerId,item.specialist,item.kind,item.title,item.prompt,
         Math.max(0,100-index),`company:${runId}:${index}`,JSON.stringify({companyRunId:runId,dependsOnTaskIds})]
      );
      const taskId=task.rows[0]?.id;
      if(!taskId)throw new Error('COMPANY_TASK_CREATE_FAILED');
      taskIds.push(taskId);
      await client.query(
        'INSERT INTO company_agent_runs(tenant_id,company_run_id,task_id,agent_key,input) VALUES($1,$2,$3,$4,$5::jsonb)',
        [input.tenantId,runId,taskId,item.specialist,JSON.stringify({kind:item.kind,title:item.title,dependsOnTaskIds})]
      );
    }
    return {runId,status:'queued',plan,created:true,provider:planReply.provider,model:planReply.model};
  });
}
