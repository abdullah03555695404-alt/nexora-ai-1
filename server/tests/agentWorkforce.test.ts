import test from 'node:test';
import assert from 'node:assert/strict';
import {NEXORA_EMPLOYEES,getNexoraWorkforce} from '../agents/agentWorkforce.ts';

test('creates nine distinct configured AI employee profiles',()=>{
  const workforce=getNexoraWorkforce();
  assert.equal(workforce.total,9);
  assert.equal(workforce.configured,9);
  assert.equal(workforce.running,0);
  assert.equal(new Set(NEXORA_EMPLOYEES.map(employee=>employee.id)).size,9);
  assert.deepEqual(NEXORA_EMPLOYEES.map(employee=>employee.role),[
    'planner','researcher','coder','tester','reviewer','image','website','app','writer'
  ]);
  assert.ok(NEXORA_EMPLOYEES.every(employee=>employee.systemPrompt.length>20));
  assert.ok(NEXORA_EMPLOYEES.every(employee=>employee.employmentStatus==='configured'));
  assert.ok(NEXORA_EMPLOYEES.every(employee=>employee.runtimeStatus==='not_started'));
});
