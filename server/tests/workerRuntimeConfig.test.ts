import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWorkerRuntimeConfig} from '../workers/workerRuntimeConfig.ts';

test('worker runtime config supplies safe defaults',()=>{
  assert.deepEqual(parseWorkerRuntimeConfig({}),{
    workerId:'nexora-worker',concurrency:2,pollMs:2000,leaseSeconds:120,heartbeatMs:30000
  });
});

test('worker runtime config accepts valid explicit settings',()=>{
  assert.deepEqual(parseWorkerRuntimeConfig({
    NEXORA_WORKER_ID:'worker-east',NEXORA_WORKER_CONCURRENCY:'4',
    NEXORA_WORKER_POLL_MS:'500',NEXORA_WORKER_LEASE_SECONDS:'90',
    NEXORA_WORKER_HEARTBEAT_MS:'15000'
  }),{workerId:'worker-east',concurrency:4,pollMs:500,leaseSeconds:90,heartbeatMs:15000});
});

test('worker runtime config rejects malformed worker identity and numeric values',()=>{
  for(const env of [
    {NEXORA_WORKER_ID:' '},{NEXORA_WORKER_ID:'x'.repeat(129)},
    {NEXORA_WORKER_CONCURRENCY:'0'},{NEXORA_WORKER_CONCURRENCY:'17'},
    {NEXORA_WORKER_CONCURRENCY:'2.5'},{NEXORA_WORKER_POLL_MS:'249'},
    {NEXORA_WORKER_POLL_MS:'60001'},{NEXORA_WORKER_POLL_MS:'NaN'},
    {NEXORA_WORKER_LEASE_SECONDS:'0'},{NEXORA_WORKER_LEASE_SECONDS:'601'},
    {NEXORA_WORKER_HEARTBEAT_MS:'999'},{NEXORA_WORKER_HEARTBEAT_MS:'60001'}
  ]) assert.throws(()=>parseWorkerRuntimeConfig(env));
});

test('worker heartbeat remains safely below the lease duration',()=>{
  assert.throws(()=>parseWorkerRuntimeConfig({
    NEXORA_WORKER_LEASE_SECONDS:'30',NEXORA_WORKER_HEARTBEAT_MS:'30000'
  }),/HEARTBEAT_MUST_BE_SHORTER_THAN_LEASE/);
});
