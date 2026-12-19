import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PgPool} from '../agents/postgresQueue.ts';
import {claimDistributedAlertSlot} from '../monitoring/alerts.ts';

test('distributed alert throttle uses an atomic PostgreSQL upsert',async()=>{
  let claimed=false;
  let calls=0;
  const pool={
    query:async(sql:string,params:unknown[]=[])=>{
      calls++;
      assert.match(sql,/ON CONFLICT\\(alert_key\\) DO UPDATE/);
      assert.match(sql,/last_sent_at <= now\\(\\)/);
      assert.equal(params[0],'worker_fatal_exception');
      if(claimed)return {rows:[],rowCount:0};
      claimed=true;
      return {rows:[{alert_key:String(params[0])}],rowCount:1};
    },
    connect:async()=>{throw new Error('not used');}
  } as unknown as PgPool;
  const results=await Promise.all([
    claimDistributedAlertSlot(pool,'worker_fatal_exception',60_000),
    claimDistributedAlertSlot(pool,'worker_fatal_exception',60_000)
  ]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(calls,2);
});

test('distributed alert throttle rejects invalid keys and windows',async()=>{
  const pool={query:async()=>({rows:[],rowCount:0}),connect:async()=>{throw new Error('not used');}} as unknown as PgPool;
  await assert.rejects(()=>claimDistributedAlertSlot(pool,'',60_000),/ALERT_THROTTLE_ARGUMENT_INVALID/);
  await assert.rejects(()=>claimDistributedAlertSlot(pool,'event',0),/ALERT_THROTTLE_ARGUMENT_INVALID/);
  await assert.rejects(()=>claimDistributedAlertSlot(pool,'event',86_400_000+1),/ALERT_THROTTLE_ARGUMENT_INVALID/);
});
