import test from 'node:test';
import assert from 'node:assert/strict';
import {processOneTask} from '../workers/queueWorker.ts';
import type {PgPool,PgClient,PgResult,QueueTask} from '../agents/postgresQueue.ts';

type Call={sql:string;params:unknown[]};
class WorkerClient implements PgClient {
  calls:Call[]=[];
  released=false;
  constructor(private task:QueueTask|null){}
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>> {
    this.calls.push({sql,params});
    const rows=sql.includes('SELECT id,owner_id,department,kind,title,prompt')&&this.task
      ?[this.task as unknown as T]:[];
    return {rows,rowCount:sql.includes('UPDATE tasks')?1:1} as PgResult<T>;
  }
  release(){this.released=true;}
}
class WorkerPool implements PgPool {
  clients:WorkerClient[]=[];
  poolCalls:Call[]=[];
  constructor(private task:QueueTask|null){}
  async connect():Promise<PgClient>{
    const client=new WorkerClient(this.task);
    this.clients.push(client);
    return client;
  }
  async query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<PgResult<T>>{
    this.poolCalls.push({sql,params});
    return {rows:[],rowCount:1} as PgResult<T>;
  }
}
const task:QueueTask={
  id:'worker-task-1',owner_id:'user-1',department:'research',kind:'research',
  title:'Research task',prompt:'Research this topic',priority:5,attempt:0,
  max_attempts:3,checkpoint:{}
};

test('processOneTask claims, checkpoints, executes and completes a registered task',async()=>{
  const pool=new WorkerPool(task);
  let handled=0;
  const processed=await processOneTask(pool,{
    research:async(_task,context)=>{
      handled++;
      assert.equal(context.workerId,'worker-a');
      await context.checkpoint({phase:'researching'});
      return {summary:'finished'};
    }
  },{workerId:'worker-a',heartbeatMs:60_000},new AbortController().signal);

  assert.equal(processed,true);
  assert.equal(handled,1);
  assert.ok(pool.clients.some(client=>client.calls.some(call=>call.sql.includes('FOR UPDATE SKIP LOCKED'))));
  assert.ok(pool.poolCalls.some(call=>call.sql.includes('UPDATE tasks SET checkpoint')));
  assert.ok(pool.clients.some(client=>client.calls.some(call=>call.sql.includes("SET state='succeeded'"))));
  assert.ok(pool.clients.every(client=>client.released));
});

test('processOneTask returns false when the queue is empty',async()=>{
  const pool=new WorkerPool(null);
  const processed=await processOneTask(pool,{}, {workerId:'worker-a'},new AbortController().signal);
  assert.equal(processed,false);
  assert.equal(pool.clients.length,1);
  assert.ok(pool.clients[0].released);
});

test('processOneTask moves a task to retry when its handler fails',async()=>{
  const pool=new WorkerPool(task);
  const processed=await processOneTask(pool,{
    research:async()=>{throw new Error('PROVIDER_UNAVAILABLE');}
  },{workerId:'worker-a',heartbeatMs:60_000},new AbortController().signal);

  assert.equal(processed,true);
  const failedUpdate=pool.clients.flatMap(client=>client.calls)
    .find(call=>call.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(failedUpdate?.params[0],'retry_wait');
});

test('processOneTask dead-letters tasks without a registered handler after max attempts',async()=>{
  const pool=new WorkerPool({...task,attempt:2,max_attempts:3});
  const processed=await processOneTask(pool,{}, {workerId:'worker-a'},new AbortController().signal);

  assert.equal(processed,true);
  const failedUpdate=pool.clients.flatMap(client=>client.calls)
    .find(call=>call.sql.includes('UPDATE tasks SET state=$1'));
  assert.equal(failedUpdate?.params[0],'dead_letter');
});

test('processOneTask does not claim work after cancellation',async()=>{
  const pool=new WorkerPool(task);
  const controller=new AbortController();
  controller.abort();
  const processed=await processOneTask(pool,{}, {workerId:'worker-a'},controller.signal);

  assert.equal(processed,false);
  assert.equal(pool.clients.length,0);
});
