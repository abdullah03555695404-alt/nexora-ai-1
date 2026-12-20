import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReadinessSnapshot} from '../monitoring/readiness.ts';

test('readiness is ready only when database, worker and at least one adapter are ready',()=>{
  const snapshot=buildReadinessSnapshot({databaseReady:true,workerEnabled:true,queueDepth:4,runningTasks:2,adapters:['gemini','mock-social']});
  assert.equal(snapshot.status,'ready');
  assert.deepEqual(snapshot.queue,{queued:4,running:2});
  assert.deepEqual(snapshot.agentRunner,{enabled:true,status:'enabled'});
  assert.deepEqual(snapshot.adapters,{ready:true,configured:['gemini','mock-social']});
});

test('readiness reports disabled worker without claiming agents are running',()=>{
  const snapshot=buildReadinessSnapshot({databaseReady:true,workerEnabled:false,queueDepth:0,runningTasks:0,adapters:['gemini']});
  assert.equal(snapshot.status,'not_ready');
  assert.deepEqual(snapshot.agentRunner,{enabled:false,status:'disabled'});
});

test('readiness reports missing adapters and database outage',()=>{
  const noAdapters=buildReadinessSnapshot({databaseReady:true,workerEnabled:true,queueDepth:0,runningTasks:0,adapters:[]});
  assert.equal(noAdapters.adapters.ready,false);
  assert.equal(noAdapters.status,'not_ready');
  const dbDown=buildReadinessSnapshot({databaseReady:false,workerEnabled:true,queueDepth:0,runningTasks:0,adapters:['gemini']});
  assert.equal(dbDown.status,'not_ready');
  assert.equal(dbDown.database,'unavailable');
});

test('readiness rejects invalid queue counters and filters invalid adapter names',()=>{
  assert.throws(()=>buildReadinessSnapshot({databaseReady:true,workerEnabled:true,queueDepth:-1,runningTasks:0,adapters:[]}),/READINESS_INPUT_INVALID/);
  const snapshot=buildReadinessSnapshot({databaseReady:true,workerEnabled:true,queueDepth:0,runningTasks:0,adapters:['','  ','gemini']});
  assert.deepEqual(snapshot.adapters.configured,['gemini']);
});
