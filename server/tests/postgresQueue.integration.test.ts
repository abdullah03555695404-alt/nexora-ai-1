import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueue,claim,checkpoint,complete,fail,recoverExpiredLeases,type PgPool,type PgClient,type PgResult} from '../agents/postgresQueue.ts';

type Call={sql:string;params:unknown[]};
class FakeClient implements PgClient {
  calls:Call[]=[];
  released=false;
  constructor(private responder:(sql:string,params:unknown[])=>PgResult|Promise<PgResult> =()=>({rows:[],rowCount:1})){}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push({sql,params});
    return await this.responder(sql,params) as PgResult<T>;
  }
  release(){this.released=true;}
}
class FakePool implements PgPool {
  calls:Call[]=[];
  client:FakeClient;
  constructor(private responder:(sql:string,params:unknown[])=>PgResult|Promise<PgResult> =()=>({rows:[],rowCount:1})){
    this.client=new FakeClient(responder);
  }
  async connect(){return this.client;}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push({sql,params});
    return await this.responder(sql,params) as PgResult<T>;
  }
}
const TENANT='11111111-1111-4111-8111-111111111111';
const TASK={id:'task-1',owner_id:'user-1',department:'research',kind:'research',title:'Research',prompt:'Find facts',priority:4,attempt:0,max_attempts:3,checkpoint:{}};

test('enqueue is tenant-scoped and idempotent for duplicate job keys',async()=>{
  const pool=new FakePool((sql)=>sql.includes('INSERT INTO tasks')?{rows:[{id:'task-1',state:'queued'}],rowCount:1}:{rows:[],rowCount:1});
  const input={tenantId:TENANT,ownerId:'user-1',department:'research',kind:'research',title:'Research',prompt:'Find facts',idempotencyKey:'client-job-1'};
  const first=await enqueue(pool,input);
  const second=await enqueue(pool,input);
  assert.deepEqual(first,{id:'task-1',state:'queued'});
  assert.deepEqual(second,{id:'task-1',state:'queued'});
  const inserts=pool.client.calls.filter(x=>x.sql.includes('INSERT INTO tasks'));
  assert.equal(inserts.length,2);
  assert.match(inserts[0].sql,/ON CONFLICT\s*\(tenant_id,idempotency_key\)/);
  assert.deepEqual(inserts[0].params.slice(0,2),[TENANT,'user-1']);
  assert.equal(pool.client.calls.filter(x=>x.sql==='COMMIT').length,2);
  assert.equal(pool.client.calls.filter(x=>x.sql.includes('task.queued')).length,2);
  assert.equal(pool.client.released,true);
});

test('enqueue rejects malformed tenant before acquiring a database client',async()=>{
  const pool=new FakePool();
  await assert.rejects(()=>enqueue(pool,{tenantId:'not-a-uuid',ownerId:'u',department:'research',kind:'research',title:'x',prompt:'x',idempotencyKey:'k'}),/INVALID_TENANT_ID/);
  assert.equal(pool.client.calls.length,0);
});

test('claim uses a transaction and SKIP LOCKED to safely claim one task',async()=>{
  const pool=new FakePool(sql=>sql.includes('SELECT id,owner_id')?{rows:[TASK],rowCount:1}:{rows:[],rowCount:1});
  const claimed=await claim(pool,'worker-a',60);
  assert.equal(claimed?.id,'task-1');
  assert.equal(claimed?.state,'running');
  assert.equal(claimed?.attempt,1);
  assert.ok(pool.client.calls.some(x=>/FOR UPDATE SKIP LOCKED/.test(x.sql)));
  assert.ok(pool.client.calls.some(x=>x.sql.includes("SET state='running'")));
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
  assert.equal(pool.client.released,true);
});

test('claim returns null and commits when queue is empty',async()=>{
  const pool=new FakePool();
  assert.equal(await claim(pool,'worker-a'),null);
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
});

test('checkpoint and complete reject work without a live lease',async()=>{
  const pool=new FakePool(()=>({rows:[],rowCount:0}));
  await assert.rejects(()=>checkpoint(pool,'task-1','worker-a',{cursor:2}),/LEASE_LOST/);
  await assert.rejects(()=>complete(pool,'task-1','worker-a',{ok:true}),/LEASE_LOST/);
  assert.equal(pool.client.calls.filter(x=>x.sql==='ROLLBACK').length,1);
  assert.equal(pool.client.released,true);
});

test('failed attempts are retried before max attempts and credentials are redacted',async()=>{
  const pool=new FakePool(sql=>sql.includes('UPDATE tasks SET state=$1')?{rows:[],rowCount:1}:{rows:[],rowCount:1});
  await fail(pool,{id:'task-1',attempt:1,max_attempts:3},'worker-a','provider failed token=secret-value');
  const update=pool.client.calls.find(x=>x.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(update?.params[0],'retry_wait');
  assert.equal(update?.params[2],'provider failed [REDACTED]');
  assert.ok(Number(update?.params[1])>=1000);
  assert.equal(pool.client.calls.some(x=>x.sql.includes('INSERT INTO dead_letter_queue')),false);
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
});

test('final failed attempt moves task to dead-letter queue atomically',async()=>{
  const pool=new FakePool(sql=>sql.includes('UPDATE tasks SET state=$1')?{rows:[],rowCount:1}:{rows:[],rowCount:1});
  await fail(pool,{id:'task-1',attempt:3,max_attempts:3},'worker-a','provider unavailable');
  const update=pool.client.calls.find(x=>x.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(update?.params[0],'dead_letter');
  assert.ok(pool.client.calls.some(x=>x.sql.includes('INSERT INTO dead_letter_queue')));
  assert.ok(pool.client.calls.some(x=>x.sql.includes('INSERT INTO audit_logs')&&x.params[1]==='task.dead_letter'));
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
});

test('lost lease while failing rolls back without writing a dead-letter record',async()=>{
  const pool=new FakePool(sql=>sql.includes('UPDATE tasks SET state=$1')?{rows:[],rowCount:0}:{rows:[],rowCount:1});
  await assert.rejects(()=>fail(pool,{id:'task-1',attempt:3,max_attempts:3},'worker-a','failed'),/LEASE_LOST/);
  assert.ok(pool.client.calls.some(x=>x.sql==='ROLLBACK'));
  assert.equal(pool.client.calls.some(x=>x.sql.includes('INSERT INTO dead_letter_queue')),false);
  assert.equal(pool.client.released,true);
});

test('expired leases are recovered and exhausted attempts enter the dead-letter queue',async()=>{
  const expired=[
    {id:'retry-1',attempt:1,max_attempts:3,last_error:null,state:'retry_wait'},
    {id:'dead-1',attempt:3,max_attempts:3,last_error:'last attempt failed',state:'dead_letter'}
  ];
  const pool=new FakePool(sql=>sql.includes('SELECT DISTINCT tenant_id')?{rows:[{tenant_id:TENANT}],rowCount:1}:sql.includes('WITH expired AS')?{rows:expired,rowCount:2}:{rows:[],rowCount:1});
  const result=await recoverExpiredLeases(pool,25);
  assert.deepEqual(result,{recovered:2,deadLettered:1});
  assert.ok(pool.client.calls.some(x=>x.sql.includes('FOR UPDATE SKIP LOCKED')));
  assert.ok(pool.client.calls.some(x=>x.sql.includes('INSERT INTO dead_letter_queue')&&x.params[0]==='dead-1'));
  assert.ok(pool.client.calls.some(x=>x.sql.includes('INSERT INTO audit_logs')&&x.params[1]==='task.lease_expired_retry'));
  assert.ok(pool.client.calls.some(x=>x.sql.includes('INSERT INTO audit_logs')&&x.params[1]==='task.lease_expired_dead_letter'));
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
  assert.equal(pool.client.released,true);
});

test('expired lease recovery rejects a non-finite batch limit',async()=>{
  const pool=new FakePool();
  await assert.rejects(()=>recoverExpiredLeases(pool,Number.NaN),/QUEUE_RECOVERY_LIMIT_INVALID/);
  assert.equal(pool.client.calls.length,0);
});
