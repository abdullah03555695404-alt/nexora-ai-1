import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueue} from '../agents/postgresQueue.ts';
import type {PgPool,PgClient,PgResult} from '../agents/postgresQueue.ts';

type Call={sql:string;params:unknown[]};
class QueueClient implements PgClient{
  calls:Call[]=[];
  released=false;
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.calls.push({sql,params});
    const rows=sql.includes('INSERT INTO tasks')?[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',state:'queued'}]:[];
    return {rows:rows as T[],rowCount:rows.length||1};
  }
  release(){this.released=true;}
}
class QueuePool implements PgPool{
  client=new QueueClient();
  connects=0;
  async connect(){this.connects++;return this.client;}
  async query<T=Record<string,unknown>>():Promise<PgResult<T>>{
    return {rows:[],rowCount:0};
  }
}
const valid={
  tenantId:'11111111-1111-4111-8111-111111111111',
  ownerId:'owner-1',department:'research',kind:'research',
  title:'Research brief',prompt:'Summarize the supplied material.',
  priority:10,maxAttempts:3,idempotencyKey:'request-001'
};

test('enqueue rejects malformed required strings and identifiers before connecting',async()=>{
  const pool=new QueuePool();
  await assert.rejects(()=>enqueue(pool,{...valid,tenantId:'not-a-uuid'}),/INVALID_TENANT_ID/);
  await assert.rejects(()=>enqueue(pool,{...valid,ownerId:'   '}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,department:''}),/TASK_INPUT_INVALID/);\n  await assert.rejects(()=>enqueue(pool,{...valid,department:undefined as unknown as string}),/TASK_INPUT_INVALID/);\n  await assert.rejects(()=>enqueue(pool,{...valid,kind:undefined as unknown as string}),/TASK_INPUT_INVALID/);\n  await assert.rejects(()=>enqueue(pool,{...valid,idempotencyKey:undefined as unknown as string}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,kind:'x'.repeat(65)}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,title:'x'.repeat(241)}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,prompt:'x'.repeat(50001)}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,idempotencyKey:'bad key'}),/TASK_INPUT_INVALID/);
  assert.equal(pool.connects,0);
});

test('enqueue rejects unsafe priority and attempt limits instead of silently coercing them',async()=>{
  const pool=new QueuePool();
  await assert.rejects(()=>enqueue(pool,{...valid,priority:Number.NaN}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,priority:101}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,maxAttempts:0}),/TASK_INPUT_INVALID/);
  await assert.rejects(()=>enqueue(pool,{...valid,maxAttempts:9}),/TASK_INPUT_INVALID/);
  assert.equal(pool.connects,0);
});

test('enqueue writes validated values in a tenant transaction and returns normalized state',async()=>{
  const pool=new QueuePool();
  const result=await enqueue(pool,valid);
  assert.equal(result.id,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(result.state,'queued');
  assert.equal(pool.client.calls[0]?.sql,'BEGIN');
  assert.match(pool.client.calls[1]?.sql||'',/set_config\('app.tenant_id'/);
  const insert=pool.client.calls.find(call=>call.sql.includes('INSERT INTO tasks'));
  assert.deepEqual(insert?.params.slice(0,9),[
    valid.tenantId,valid.ownerId,valid.department,valid.kind,valid.title,
    valid.prompt,10,3,valid.idempotencyKey
  ]);
  assert.ok(pool.client.calls.some(call=>call.sql.includes('INSERT INTO audit_logs')));
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
  assert.equal(pool.client.released,true);
});
