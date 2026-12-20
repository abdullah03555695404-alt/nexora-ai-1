import test from 'node:test';
import assert from 'node:assert/strict';
import {runAgentLifecycle} from '../agents/agentLifecycle.ts';

test('agent lifecycle emits queued, running, and succeeded transitions',async()=>{
  const statuses:string[]=[];
  const result=await runAgentLifecycle({taskId:'task-1',onStatus:s=>statuses.push(s),run:async()=>({answer:42})});
  assert.deepEqual(statuses,['queued','running','succeeded']);
  assert.deepEqual(result,{status:'succeeded',output:{answer:42}});
});
test('agent lifecycle records failure and returns a bounded safe error code',async()=>{
  const result=await runAgentLifecycle({taskId:'task-2',run:async()=>{throw new Error('PROVIDER_TIMEOUT');}});
  assert.deepEqual(result,{status:'failed',error:'PROVIDER_TIMEOUT'});
});
test('agent lifecycle honors cancellation before work starts',async()=>{
  const controller=new AbortController();controller.abort();
  let called=false;
  const result=await runAgentLifecycle({taskId:'task-3',signal:controller.signal,run:async()=>{called=true;return{};}});
  assert.equal(called,false);
  assert.equal(result.status,'cancelled');
});
test('agent lifecycle converts cancellation during work to cancelled state',async()=>{
  const controller=new AbortController();
  const promise=runAgentLifecycle({taskId:'task-4',signal:controller.signal,run:async()=>{controller.abort();return {ok:true};}});
  const result=await promise;
  assert.equal(result.status,'cancelled');
});
