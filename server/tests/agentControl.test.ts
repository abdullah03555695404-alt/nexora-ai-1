import test from 'node:test';
import assert from 'node:assert/strict';
import {createAgentControl} from '../agents/agentControl.ts';

test('agent control pauses new work and resumes waiters safely',async()=>{
  const control=createAgentControl();
  assert.equal(control.status,'running');
  control.pause();
  assert.equal(control.status,'paused');
  let resumed=false;
  const waiting=control.waitUntilResumed().then(value=>{resumed=value;});
  await Promise.resolve();
  assert.equal(resumed,false);
  control.resume();
  await waiting;
  assert.equal(resumed,true);
  assert.equal(control.status,'running');
});

test('agent control pause and resume are idempotent',()=>{
  const control=createAgentControl();
  control.pause();control.pause();
  assert.equal(control.status,'paused');
  control.resume();control.resume();
  assert.equal(control.status,'running');
});

test('agent control exits a paused wait when shutdown is requested',async()=>{
  const control=createAgentControl();
  control.pause();
  const controller=new AbortController();
  const waiting=control.waitUntilResumed(controller.signal);
  controller.abort();
  assert.equal(await waiting,false);
});

test('stopped agent control cannot be resumed',async()=>{
  const control=createAgentControl();
  control.pause();control.stop();
  assert.equal(control.status,'stopped');
  control.resume();
  assert.equal(await control.waitUntilResumed(),false);
});
