import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRetryDelayMs,shouldDeadLetter,sanitizeQueueError} from '../agents/queueRetryPolicy.ts';

test('retry delay grows exponentially and accepts deterministic jitter',()=>{
  assert.equal(calculateRetryDelayMs(1,0),1000);
  assert.equal(calculateRetryDelayMs(2,250),2250);
  assert.equal(calculateRetryDelayMs(3,999),4999);
});

test('retry delay is capped at six hours',()=>{
  assert.equal(calculateRetryDelayMs(30,999),6*60*60*1000);
});

test('retry delay rejects invalid attempts and jitter',()=>{
  for(const attempt of [0,-1,1.5,NaN,Infinity])assert.throws(()=>calculateRetryDelayMs(attempt,0),/QUEUE_RETRY_INPUT_INVALID/);
  for(const jitter of [-1,1000,1.2,NaN])assert.throws(()=>calculateRetryDelayMs(1,jitter),/QUEUE_RETRY_INPUT_INVALID/);
});

test('dead-letter decision is false until max attempts are exhausted',()=>{
  assert.equal(shouldDeadLetter(1,3),false);
  assert.equal(shouldDeadLetter(2,3),false);
  assert.equal(shouldDeadLetter(3,3),true);
  assert.equal(shouldDeadLetter(4,3),true);
});

test('dead-letter decision rejects invalid counters',()=>{
  for(const [attempt,max] of [[0,3],[-1,3],[1,0],[1,1.5],[NaN,3]] as number[][])
    assert.throws(()=>shouldDeadLetter(attempt,max),/QUEUE_RETRY_INPUT_INVALID/);
});

test('queue errors are bounded and redact credential-like values',()=>{
  assert.equal(sanitizeQueueError('provider failed token=abc123 password: hunter2'),'provider failed [REDACTED] [REDACTED]');
  assert.equal(sanitizeQueueError('x'.repeat(2500)).length,2000);
  assert.equal(sanitizeQueueError('  worker failed  '),'worker failed');
});
