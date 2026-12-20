import test from 'node:test';
import assert from 'node:assert/strict';
import {isTaskKind, SUPPORTED_TASK_KINDS} from '../agents/agentTypes.ts';

test('all specialist task kinds are accepted by the public task API contract',()=>{
  for(const kind of ['research','code','image','website','app','qa','writing'])
    assert.equal(isTaskKind(kind),true,kind);
});

test('unsupported and malformed task kinds are rejected',()=>{
  for(const kind of ['admin','publish','video',null,undefined,42,{}])
    assert.equal(isTaskKind(kind),false,String(kind));
});

test('the supported task kind list is stable and complete',()=>{
  assert.deepEqual(SUPPORTED_TASK_KINDS,['research','code','image','website','app','qa','writing']);
});
