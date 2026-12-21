import test from 'node:test';
import assert from 'node:assert/strict';
import {getAgentProfile} from '../agents/agentProfiles.ts';

test('routes each supported text task to its specialist agent',()=>{
  assert.equal(getAgentProfile('research').role,'researcher');
  assert.equal(getAgentProfile('code').role,'coder');
  assert.equal(getAgentProfile('website').role,'website');
  assert.equal(getAgentProfile('app').role,'app');
  assert.equal(getAgentProfile('qa').role,'tester');
  assert.equal(getAgentProfile('writing').role,'writer');
});
test('specialist prompts are non-empty and role-specific',()=>{
  const kinds=['research','code','website','app','qa','writing'];
  const prompts=kinds.map(kind=>getAgentProfile(kind).systemPrompt);
  assert.ok(prompts.every(prompt=>prompt.trim().length>=20));
  assert.equal(new Set(prompts).size,prompts.length);
});
test('unknown task kinds fail safe to reviewer guidance',()=>{
  const profile=getAgentProfile('unknown-task');
  assert.equal(profile.role,'reviewer');
  assert.match(profile.systemPrompt,/security|reliability|privacy|cost/i);
});

test('uses an explicitly assigned employee role for queued tasks',()=>{
  const profile=getAgentProfile('research','security_operations');
  assert.equal(profile.role,'security_operations');
  assert.match(profile.systemPrompt,/security signals|vulnerabilities/i);
});
test('rejects unknown employee role assignments',()=>{
  assert.throws(()=>getAgentProfile('research','not_an_employee'),/AGENT_ROLE_INVALID/);
});
