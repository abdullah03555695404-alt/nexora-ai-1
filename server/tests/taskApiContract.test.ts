import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTaskSubmission,mapTaskApiError} from '../agents/taskApiContract.ts';

test('task submission trims a valid goal and preserves a bounded idempotency key',()=>{
  assert.deepEqual(parseTaskSubmission({prompt:'  Build a site  ',idempotencyKey:'goal-2026-001'}),{
    goal:'Build a site',idempotencyKey:'goal-2026-001'
  });
});
test('task submission rejects missing, oversized, and non-string prompts',()=>{
  for(const body of [{},{prompt:''},{prompt:42},{prompt:'x'.repeat(20001)}])
    assert.throws(()=>parseTaskSubmission(body),/TASK_PROMPT_INVALID/);
});
test('task submission rejects malformed idempotency keys',()=>{
  for(const idempotencyKey of ['short','bad key!','x'.repeat(201)])
    assert.throws(()=>parseTaskSubmission({prompt:'valid',idempotencyKey}),/TASK_IDEMPOTENCY_KEY_INVALID/);
});
test('task API errors map to safe HTTP statuses without exposing internals',()=>{
  assert.deepEqual(mapTaskApiError(new Error('TENANT_MEMBERSHIP_REQUIRED')),{status:403,code:'TENANT_MEMBERSHIP_REQUIRED'});
  assert.deepEqual(mapTaskApiError(new Error('DATABASE_URL is secret detail')),{status:503,code:'TASK_SERVICE_UNAVAILABLE'});
  assert.deepEqual(mapTaskApiError(new Error('bad input')),{status:400,code:'TASK_REQUEST_FAILED'});
});
