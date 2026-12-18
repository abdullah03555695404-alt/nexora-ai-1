import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';

const testUrl=process.env.TEST_DATABASE_URL;
test('PostgreSQL 15+ migrations and durable queue integration', {skip:!testUrl?'TEST_DATABASE_URL is not configured; requires a dedicated disposable PostgreSQL 15+ database.':false}, async()=>{
 process.env.DATABASE_URL=testUrl!;
 process.env.PG_SSL=process.env.TEST_PG_SSL||'false';
 const [{getPostgresPool,closePostgresPool},{runPostgresMigrations},{enqueue,claim,checkpoint,complete,fail}]=await Promise.all([
  import('../db/postgres/pool.ts'),import('../db/postgres/migrate.ts'),import('../agents/postgresQueue.ts')
 ]);
 const pool=await getPostgresPool();
 const keys=[randomUUID(),randomUUID()];
 let taskIds:string[]=[];
 try{
  const v=await pool.query<{version_num:number}>("SELECT current_setting('server_version_num')::int AS version_num");
  assert.ok(Number(v.rows[0].version_num)>=150000,'PostgreSQL 15 or newer is required');
  const first=await runPostgresMigrations();const second=await runPostgresMigrations();
  assert.ok(first.applied.length+first.skipped.length>=1);
  assert.ok(second.skipped.includes('001_initial_schema'),'second migration run must be idempotent');
  const a=await enqueue(pool,{ownerId:'integration-test',department:'research',kind:'integration-success',title:'queue success test',prompt:'safe test payload',priority:10,maxAttempts:3,idempotencyKey:keys[0]});
  const duplicate=await enqueue(pool,{ownerId:'integration-test',department:'research',kind:'integration-success',title:'duplicate',prompt:'duplicate',idempotencyKey:keys[0]});
  assert.equal(a.id,duplicate.id,'idempotency key must not create duplicate task');
  taskIds.push(String(a.id));
  const claimed=await claim(pool,'integration-worker-success',30);
  assert.ok(claimed);assert.equal(claimed!.id,a.id);
  await checkpoint(pool,a.id,'integration-worker-success',{phase:'integration-checkpoint',cursor:1});
  await complete(pool,a.id,'integration-worker-success',{ok:true});
  const done=await pool.query<{state:string;checkpoint:Record<string,unknown>}>('SELECT state,checkpoint FROM tasks WHERE id=$1',[a.id]);
  assert.equal(done.rows[0].state,'succeeded');
  assert.equal(done.rows[0].checkpoint.phase,'integration-checkpoint');

  const b=await enqueue(pool,{ownerId:'integration-test',department:'qa',kind:'integration-dead-letter',title:'queue DLQ test',prompt:'safe test payload',maxAttempts:1,idempotencyKey:keys[1]});
  taskIds.push(String(b.id));
  const claimedFail=await claim(pool,'integration-worker-fail',30);
  assert.ok(claimedFail);assert.equal(claimedFail!.id,b.id);
  await fail(pool,claimedFail!,'integration-worker-fail','intentional integration-test failure');
  const dlq=await pool.query<{state:string}>('SELECT state FROM tasks WHERE id=$1',[b.id]);
  assert.equal(dlq.rows[0].state,'dead_letter');
  const dlqRow=await pool.query<{task_id:string}>('SELECT task_id FROM dead_letter_queue WHERE task_id=$1',[b.id]);
  assert.equal(dlqRow.rows.length,1);
 }finally{
  if(taskIds.length){
   await pool.query('DELETE FROM dead_letter_queue WHERE task_id=ANY($1::uuid[])',[taskIds]);
   await pool.query("DELETE FROM audit_logs WHERE entity_type='task' AND entity_id=ANY($1::text[])",[taskIds]);
   await pool.query('DELETE FROM tasks WHERE id=ANY($1::uuid[])',[taskIds]);
  }
  await closePostgresPool();
 }
});
