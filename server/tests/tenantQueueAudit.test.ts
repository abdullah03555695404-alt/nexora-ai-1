import test from 'node:test';
import assert from 'node:assert/strict';
import {claimTenantTask,completeTenantTask,failTenantTask,recoverTenantLeases} from '../agents/tenantQueue.ts';
import type {PgPool,PgClient,PgResult,QueueTask} from '../agents/postgresQueue.ts';

type Call={sql:string;params:unknown[]};
class FakeClient implements PgClient {
  calls:Call[]=[];
  released=false;
  constructor(private responder:(sql:string,params:unknown[])=>PgResult=()=>({rows:[],rowCount:1})){}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push({sql,params});return this.responder(sql,params) as PgResult<T>;
  }
  release(){this.released=true;}
}
class FakePool implements PgPool {
  client:FakeClient;
  constructor(responder:(sql:string,params:unknown[])=>PgResult=()=>({rows:[],rowCount:1})){this.client=new FakeClient(responder);}
  async connect(){return this.client;}
  async query<T=Record<string,unknown>>():Promise<PgResult<T>>{return {rows:[],rowCount:1} as PgResult<T>;}
}
const tenantId='11111111-1111-4111-8111-111111111111';
const task:QueueTask={id:'task-1',owner_id:'user-1',department:'research',kind:'research',title:'Research',prompt:'prompt',priority:1,attempt:1,max_attempts:3,checkpoint:{}};

test('tenant task claim writes a tenant-scoped audit event',async()=>{
  const pool=new FakePool((sql,_params):PgResult<Record<string,unknown>>=>{
    if(sql.includes('SELECT max_concurrency'))return {rows:[{max_concurrency:2}],rowCount:1};
    if(sql.includes('SELECT count(*)'))return {rows:[{count:'0'}],rowCount:1};
    if(sql.includes('SELECT id,owner_id'))return {rows:[task as unknown as Record<string,unknown>],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const claimed=await claimTenantTask(pool,tenantId,'worker-1',60);
  assert.equal(claimed?.id,'task-1');
  const audit=pool.client.calls.find(x=>x.sql.includes('INSERT INTO audit_logs'));
  assert.equal(audit?.params[0],tenantId);
  assert.match(audit?.sql||'',/'task.claimed'/);
  assert.equal(audit?.params[2],'task-1');
});

test('tenant task completion records succeeded transition in the audit table',async()=>{
  const pool=new FakePool();
  await completeTenantTask(pool,tenantId,'task-1','worker-1',{ok:true});
  const audit=pool.client.calls.find(x=>x.sql.includes('INSERT INTO audit_logs'));
  assert.equal(audit?.params[0],tenantId);
  assert.match(audit?.sql||'',/'task.succeeded'/);
  assert.equal(audit?.params[2],'task-1');
});

test('tenant task failure redacts credentials and records retry or dead-letter transition',async()=>{
  const pool=new FakePool();
  await failTenantTask(pool,tenantId,task,'worker-1','provider failed token=private-value');
  const update=pool.client.calls.find(x=>x.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(update?.params[2],'provider failed [REDACTED]');
  const agentUpdate=pool.client.calls.find(x=>x.sql.includes('UPDATE company_agent_runs SET status=CASE'));
  assert.equal(agentUpdate?.params[2],'provider failed [REDACTED]');
  const audit=pool.client.calls.find(x=>x.sql.includes('INSERT INTO audit_logs'));
  assert.equal(audit?.params[0],tenantId);
  assert.equal(audit?.params[2],'task.retry_scheduled');
});

test('tenant lease recovery records retry and dead-letter audit events',async()=>{
  const pool=new FakePool((sql):PgResult<Record<string,unknown>>=>sql.includes('WITH expired AS')?{
    rows:[{id:'task-dead',attempt:3,max_attempts:3,state:'dead_letter'}],rowCount:1
  }:{rows:[],rowCount:1});
  const result=await recoverTenantLeases(pool,tenantId,25);
  assert.deepEqual(result,{recovered:1,deadLettered:1});
  assert.ok(pool.client.calls.some(x=>x.sql.includes('WITH RECURSIVE blocked_dependents')));
  const audit=pool.client.calls.find(x=>x.sql.includes('INSERT INTO audit_logs'));
  assert.equal(audit?.params[0],tenantId);
  assert.equal(audit?.params[1],'task.lease_expired_dead_letter');
});

test('tenant queue rejects invalid worker lease durations and recovery limits',async()=>{
  const pool=new FakePool();
  await assert.rejects(()=>claimTenantTask(pool,tenantId,'worker-1',Number.NaN),/WORKER_LEASE_INVALID/);
  await assert.rejects(()=>recoverTenantLeases(pool,tenantId,Number.NaN),/QUEUE_RECOVERY_LIMIT_INVALID/);
  assert.equal(pool.client.calls.length,0);
});

test('dependent company tasks are not claimable until every prerequisite succeeded',async()=>{
  let dependencyGuard='';
  const pool=new FakePool((sql):PgResult<Record<string,unknown>>=>{
    if(sql.includes('SELECT max_concurrency'))return {rows:[{max_concurrency:2}],rowCount:1};
    if(sql.includes('SELECT count(*)'))return {rows:[{count:'0'}],rowCount:1};
    if(sql.includes('SELECT id,owner_id')){dependencyGuard=sql;return {rows:[],rowCount:0};}
    return {rows:[],rowCount:1};
  });
  const claimed=await claimTenantTask(pool,tenantId,'worker-1',60);
  assert.equal(claimed,null);
  assert.match(dependencyGuard,/dependsOnTaskIds/);
  assert.match(dependencyGuard,/succeeded/);
});

test('dead-lettering a prerequisite also dead-letters dependent company tasks',async()=>{
  const pool=new FakePool((sql):PgResult<Record<string,unknown>>=>{
    if(sql.includes('WITH RECURSIVE blocked_dependents'))return {rows:[{id:'dependent-task'}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  await failTenantTask(pool,tenantId,{...task,attempt:3,max_attempts:3},'worker-1','FINAL_FAILURE');
  assert.ok(pool.client.calls.some(x=>x.sql.includes('WITH RECURSIVE blocked_dependents')));
  assert.ok(pool.client.calls.some(x=>x.sql.includes('UPDATE company_agent_runs')&&x.params.includes('dependent-task')));
  assert.ok(pool.client.calls.some(x=>x.sql.includes('DEPENDENCY_FAILED')&&x.params.includes('dependent-task')));
});


test('tenant task retry uses the shared bounded exponential policy with jitter',async()=>{
  const pool=new FakePool();
  const originalRandom=Math.random;
  Math.random=()=>0.5;
  try{
    await failTenantTask(pool,tenantId,task,'worker-1','temporary failure');
  }finally{
    Math.random=originalRandom;
  }
  const update=pool.client.calls.find(x=>x.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(update?.params[0],'retry_wait');
  assert.equal(update?.params[1],1500);
});

test('tenant task failure rejects invalid retry counters before database writes',async()=>{
  const pool=new FakePool();
  await assert.rejects(
    ()=>failTenantTask(pool,tenantId,{...task,attempt:0},'worker-1','failure'),
    /QUEUE_RETRY_INPUT_INVALID/
  );
  assert.equal(pool.client.calls.length,0);
});
