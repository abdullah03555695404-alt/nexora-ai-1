import test from 'node:test';
import assert from 'node:assert/strict';
import {reserveTenantBudget,settleTenantBudget} from '../agents/tenantQueue.ts';
import type {PgPool,PgClient,PgResult} from '../agents/postgresQueue.ts';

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
  constructor(responder:(sql:string,params:unknown[])=>PgResult){this.client=new FakeClient(responder);}
  async connect(){return this.client;}
  async query<T=Record<string,unknown>>():Promise<PgResult<T>>{return {rows:[],rowCount:1} as PgResult<T>;}
}
const tenantId='11111111-1111-4111-8111-111111111111';
const input={tenantId,provider:'google',model:'gemini-test',idempotencyKey:'budget-job-0001',tokensIn:10,tokensOut:20,costMicros:30,taskId:'task-1'};

test('budget settlement rolls back reservation when ledger insert conflicts',async()=>{
  const pool=new FakePool(sql=>{
    if(sql.includes('UPDATE budget_reservations'))return {rows:[{id:'reservation-1',task_id:'task-1'}],rowCount:1};
    if(sql.includes('INSERT INTO spend_ledger'))return {rows:[],rowCount:0};
    return {rows:[],rowCount:1};
  });
  await assert.rejects(()=>settleTenantBudget(pool,input),/BUDGET_LEDGER_IDEMPOTENCY_CONFLICT/);
  assert.ok(pool.client.calls.some(call=>call.sql==='ROLLBACK'));
  assert.equal(pool.client.calls.some(call=>call.sql==='COMMIT'),false);
  assert.equal(pool.client.released,true);
});

test('budget settlement rejects a task id that differs from its reservation',async()=>{
  const pool=new FakePool(sql=>sql.includes('UPDATE budget_reservations')
    ?{rows:[{id:'reservation-1',task_id:'task-1'}],rowCount:1}
    :{rows:[{id:'ledger-1'}],rowCount:1});
  await assert.rejects(()=>settleTenantBudget(pool,{...input,taskId:'task-2'}),/BUDGET_RESERVATION_TASK_MISMATCH/);
  assert.ok(pool.client.calls.some(call=>call.sql==='ROLLBACK'));
  assert.equal(pool.client.calls.some(call=>call.sql.includes('INSERT INTO spend_ledger')),false);
});

test('budget settlement uses the reservation task id when caller omits it',async()=>{
  const pool=new FakePool(sql=>sql.includes('UPDATE budget_reservations')
    ?{rows:[{id:'reservation-1',task_id:'task-1'}],rowCount:1}
    :sql.includes('INSERT INTO spend_ledger')?{rows:[{id:'ledger-1'}],rowCount:1}:{rows:[],rowCount:1});
  await settleTenantBudget(pool,{...input,taskId:undefined});
  const ledger=pool.client.calls.find(call=>call.sql.includes('INSERT INTO spend_ledger'));
  assert.equal(ledger?.params[3],'task-1');
  assert.equal(pool.client.calls.at(-1)?.sql,'COMMIT');
});

test('budget reservation fails closed on bigint spend counters beyond Number safe precision',async()=>{
  const pool=new FakePool(sql=>{
    if(sql.includes('SELECT daily_spend_cap_micros'))return {rows:[{daily_spend_cap_micros:'9007199254740992',daily_token_cap:'9007199254740992'}],rowCount:1};
    if(sql.includes('SELECT id,state,reserved_cost_micros'))return {rows:[],rowCount:0};
    if(sql.includes('FROM spend_ledger'))return {rows:[{cost:'9007199254740991',tokens:'0'}],rowCount:1};
    if(sql.includes('FROM budget_reservations'))return {rows:[{cost:'0',tokens:'0'}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  await assert.rejects(()=>reserveTenantBudget(pool,{
    tenantId,taskId:'task-2',idempotencyKey:'budget-large-counter',
    estimatedCostMicros:2,estimatedTokens:1
  }),/TENANT_DAILY_SPEND_BUDGET_EXCEEDED/);
  assert.equal(pool.client.calls.some(call=>call.sql.includes('INSERT INTO budget_reservations')),false);
});
