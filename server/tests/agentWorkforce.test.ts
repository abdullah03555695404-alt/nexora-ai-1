import test from 'node:test';
import assert from 'node:assert/strict';
import {NEXORA_EMPLOYEES,getNexoraWorkforce} from '../agents/agentWorkforce.ts';

test('creates forty distinct configured AI employee profiles',()=>{
  const workforce=getNexoraWorkforce();
  assert.equal(workforce.total,40);
  assert.equal(workforce.newlyAdded,31);
  assert.equal(workforce.existing,9);
  assert.equal(workforce.configured,40);
  assert.equal(workforce.running,0);
  assert.equal(new Set(NEXORA_EMPLOYEES.map(employee=>employee.id)).size,40);
  assert.deepEqual(NEXORA_EMPLOYEES.map(employee=>employee.role),[
    'planner','researcher','coder','tester','reviewer','image','website','app','writer',
    'data_analyst','devops','database','security','product_manager','ux_designer','integrator','documentation','support','cost_controller',
    'cloud_architect','frontend','backend','mobile','performance','accessibility','localization','seo','marketing','sales','finance','compliance','privacy','qa_automation','release_manager','incident_manager','workflow_automation','ai_evaluator','integration_tester','data_engineer','security_operations'
  ]);
  assert.ok(NEXORA_EMPLOYEES.every(employee=>employee.systemPrompt.length>20));
  assert.ok(NEXORA_EMPLOYEES.every(employee=>employee.employmentStatus==='configured'));
  assert.ok(NEXORA_EMPLOYEES.every(employee=>employee.runtimeStatus==='not_started'));
});
