import test from 'node:test';
import assert from 'node:assert/strict';
import {claim,extendLease,fail} from '../agents/postgresQueue.ts';
import type {PgPool,PgClient,PgResult,QueueTask} from '../agents/postgresQueue.ts';

type Call={sql:string;params:unknown[]};
class FakeClient implements PgClient {
  calls:Call[]=[];
  released=false;
  constructor(private responder:(sql:string,params:unknown[])=>PgResult=()=>({rows:[],rowCount:1})){}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push({sql,params});
    return this.responder(sql,params) as PgResult<T>;
  }
  release(){this.released=true;}
}
class FakePool implements PgPool {
  client:FakeClient;
  connects=0;
  poolCalls:Call[]=[];
  constructor(responder:(sql:string,params:unknown[])=>PgResult=()=>({rows:[],rowCount:1})){
    this.client=new FakeClient(responder);
  }
  async connect(){this.connects++;return this.client;}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.poolCalls.push({sql,params});
    return {rows:[],rowCount:1} as PgResult<T>;
  }
}
const task:QueueTask={
  id:'task-queue-1',owner_id:'user-1',department:'research',kind:'research',
  title:'Research',prompt:'prompt',priority:10,attempt:1,max_attempts:3,checkpoint:{}
};

test('claim rejects invalid worker IDs and lease durations before acquiring a connection',async()=>{
  const pool=new FakePool();
  await assert.rejects(()=>claim(pool,'   ',90),/QUEUE_WORKER_INPUT_INVALID/);
  await assert.rejects(()=>claim(pool,'worker-1',0),/QUEUE_WORKER_INPUT_INVALID/);
  await assert.rejects(()=>claim(pool,'worker-1',Number.NaN),/QUEUE_WORKER_INPUT_INVALID/);
  await assert.rejects(()=>claim(pool,'x'.repeat(129),90),/QUEUE_WORKER_INPUT_INVALID/);
  assert.equal(pool.connects,0);
});

test('claim clamps leases to the supported 15-to-600 second range',async()=>{
  const pool=new FakePool(sql=>sql.includes('SELECT id,owner_id')?{
    rows:[task as unknown as Record<string,unknown>],rowCount:1
  }:{rows:[],rowCount:1});
  const claimed=await claim(pool,'worker-1',900);
  assert.equal(claimed?.id,task.id);
  const update=pool.client.calls.find(call=>call.sql.includes("SET state='running'"));
  assert.equal(update?.params[1],600);
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
  assert.equal(pool.client.released,true);
});

test('extendLease validates and clamps lease durations',async()=>{
  const pool=new FakePool();
  await assert.rejects(()=>extendLease(pool,'task-1','worker-1',Number.NaN),/QUEUE_WORKER_INPUT_INVALID/);
  assert.equal(pool.client.calls.length,0);
  await extendLease(pool,'task-1','worker-1',1);
  assert.equal(pool.poolCalls[0]?.params[0],15);
});

test('fail rolls back and releases the connection when the worker lease was lost',async()=>{
  const pool=new FakePool(sql=>sql.includes('UPDATE tasks SET state=$1')?{rows:[],rowCount:0}:{rows:[],rowCount:1});
  await assert.rejects(()=>fail(pool,{id:'task-1',attempt:1,max_attempts:3},'worker-1','network timeout'),/LEASE_LOST/);
  assert.equal(pool.client.calls.at(-1)?.sql,'ROLLBACK');
  assert.equal(pool.client.released,true);
});

test('fail writes a redacted retry transition and commits atomically',async()=>{
  const pool=new FakePool();
  const originalRandom=Math.random;
  Math.random=()=>0;
  try{
    await fail(pool,{id:'task-1',attempt:1,max_attempts:3},'worker-1','token=secret-value');
  }finally{
    Math.random=originalRandom;
  }
  const update=pool.client.calls.find(call=>call.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(update?.params[0],'retry_wait');
  assert.equal(update?.params[1],1000);
  assert.equal(update?.params[2],'[REDACTED]');
  const audit=pool.client.calls.find(call=>call.sql.includes('INSERT INTO audit_logs'));
  assert.equal(audit?.params[1],'task.retry_scheduled');
  assert.equal(JSON.stringify(audit?.params).includes('secret-value'),false);
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
});

test('fail writes a dead-letter record after the maximum attempt',async()=>{
  const pool=new FakePool();
  await fail(pool,{id:'task-dead',attempt:3,max_attempts:3},'worker-1','provider unavailable');
  assert.ok(pool.client.calls.some(call=>call.sql.includes('INSERT INTO dead_letter_queue')));
  const audit=pool.client.calls.find(call=>call.sql.includes('INSERT INTO audit_logs'));
  assert.equal(audit?.params[1],'task.dead_letter');
});
