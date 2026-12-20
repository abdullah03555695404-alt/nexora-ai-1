import test from 'node:test';
import assert from 'node:assert/strict';
import {orchestrateCompanyGoal,type CompanyGoalPlanner} from '../agents/companyOrchestrator.ts';
import type {PgPool,PgClient,PgResult} from '../agents/postgresQueue.ts';

type Call={sql:string;params:unknown[]};
class FakeClient implements PgClient {
  calls:Call[]=[];
  released=false;
  constructor(private respond:(sql:string,params:unknown[])=>PgResult=()=>({rows:[],rowCount:1})){}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push({sql,params});return this.respond(sql,params) as PgResult<T>;
  }
  release(){this.released=true;}
}
class FakePool implements PgPool {
  client:FakeClient;
  constructor(respond?:(sql:string,params:unknown[])=>PgResult){this.client=new FakeClient(respond);}
  async connect(){return this.client;}
  async query<T=Record<string,unknown>>():Promise<PgResult<T>>{return {rows:[],rowCount:1} as PgResult<T>;}
}
const tenantId='11111111-1111-4111-8111-111111111111';
const planner:CompanyGoalPlanner=async()=>({provider:'gemini',model:'test-model',fullText:JSON.stringify({tasks:[
  {specialist:'text',kind:'research',title:'Research',prompt:'Research the topic',dependsOn:[]},
  {specialist:'text',kind:'writing',title:'Write report',prompt:'Write from research',dependsOn:[0]}
]})});

test('orchestrator creates a company run and durable specialist tasks atomically',async()=>{
  const pool=new FakePool(sql=>{
    if(sql.includes('SELECT id,status,plan FROM company_runs'))return {rows:[],rowCount:0};
    if(sql.includes('INSERT INTO company_runs'))return {rows:[{id:'run-1'}],rowCount:1};
    if(sql.includes('INSERT INTO tasks'))return {rows:[{id:'task-'+pool.client.calls.filter(x=>x.sql.includes('INSERT INTO tasks')).length}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const result=await orchestrateCompanyGoal(pool,{tenantId,ownerId:'user-1',goal:'Build a researched report',idempotencyKey:'company-run-001'},planner);
  assert.equal(result.created,true);
  assert.equal(result.runId,'run-1');
  assert.equal(result.status,'queued');
  assert.equal(pool.client.calls.filter(x=>x.sql.includes('INSERT INTO tasks')).length,2);
  const taskInserts=pool.client.calls.filter(x=>x.sql.includes('INSERT INTO tasks'));
  assert.deepEqual(JSON.parse(String(taskInserts[0].params[8])).dependsOnTaskIds,[]);
  assert.deepEqual(JSON.parse(String(taskInserts[1].params[8])).dependsOnTaskIds,['task-1']);
  assert.equal(pool.client.calls.filter(x=>x.sql.includes('INSERT INTO company_agent_runs')).length,2);
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
  assert.equal(pool.client.released,true);
});

test('orchestrator returns existing run for duplicate idempotency key without planning again',async()=>{
  let plannerCalls=0;
  const pool=new FakePool(sql=>sql.includes('SELECT id,status,plan FROM company_runs')
    ?{rows:[{id:'existing-run',status:'running',plan:[]}],rowCount:1}:{rows:[],rowCount:1});
  const result=await orchestrateCompanyGoal(pool,{tenantId,ownerId:'user-1',goal:'Build a report',idempotencyKey:'company-run-002'},async()=>{plannerCalls++;return {provider:'gemini',model:'test',fullText:'[]'};});
  assert.deepEqual(result,{runId:'existing-run',status:'running',plan:[],created:false});
  assert.equal(plannerCalls,0);
  assert.equal(pool.client.calls.some(x=>x.sql.includes('INSERT INTO tasks')),false);
});

test('orchestrator rejects malformed goals, idempotency keys and plans before persisting tasks',async()=>{
  const pool=new FakePool();
  await assert.rejects(()=>orchestrateCompanyGoal(pool,{tenantId,ownerId:'user-1',goal:'  '},planner),/GOAL_MUST_BE_1_TO_20000_CHARACTERS/);
  await assert.rejects(()=>orchestrateCompanyGoal(pool,{tenantId,ownerId:'user-1',goal:'valid goal',idempotencyKey:'bad key'},planner),/COMPANY_RUN_IDEMPOTENCY_KEY_INVALID/);
  await assert.rejects(()=>orchestrateCompanyGoal(pool,{tenantId,ownerId:'user-1',goal:'valid goal'},async()=>({provider:'gemini',model:'test',fullText:'not-json'})),/ORCHESTRATOR_PLAN_INVALID/);
  await assert.rejects(()=>orchestrateCompanyGoal(pool,{tenantId,ownerId:'user-1',goal:'valid goal'},async()=>({provider:'gemini',model:'test',fullText:JSON.stringify({tasks:[{kind:'research',title:'A',prompt:'A',dependsOn:[2]}]})})),/ORCHESTRATOR_DEPENDENCY_INVALID/);
  assert.equal(pool.client.calls.some(x=>x.sql.includes('INSERT INTO tasks')),false);
});

test('default company planner fails closed until Gemini free-tier use is explicitly confirmed',async()=>{
  const previous=process.env.NEXORA_GEMINI_FREE_TIER_CONFIRMED;
  delete process.env.NEXORA_GEMINI_FREE_TIER_CONFIRMED;
  try{
    await assert.rejects(
      ()=>orchestrateCompanyGoal(new FakePool(),{tenantId,ownerId:'user-1',goal:'Build a report',idempotencyKey:'company-run-guard'}),
      /GEMINI_FREE_TIER_NOT_CONFIRMED/
    );
  }finally{
    if(previous===undefined)delete process.env.NEXORA_GEMINI_FREE_TIER_CONFIRMED;
    else process.env.NEXORA_GEMINI_FREE_TIER_CONFIRMED=previous;
  }
});
