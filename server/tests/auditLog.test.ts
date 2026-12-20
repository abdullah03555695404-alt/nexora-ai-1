import test from 'node:test';
import assert from 'node:assert/strict';
import {createAuditRecord,redactAuditData} from '../monitoring/auditLog.ts';

test('audit redaction removes secrets and common personal identifiers recursively',()=>{
  const result=redactAuditData({
    accessToken:'abc',password:'hunter2',email:'person@example.test',
    nested:{authorization:'Bearer token-value',phone:'+1 555 0100',safe:'ok'}
  }) as Record<string,unknown>;
  assert.equal(result.accessToken,'[REDACTED]');
  assert.equal(result.password,'[REDACTED]');
  assert.equal(result.email,'[REDACTED]');
  assert.deepEqual(result.nested,{authorization:'[REDACTED]',phone:'[REDACTED]',safe:'ok'});
});

test('audit record validates event fields and returns structured redacted data',()=>{
  const record=createAuditRecord({
    event:'social.publish_attempt',actorType:'worker',entityType:'social_post',
    entityId:'post-1',details:{platform:'instagram',apiKey:'not-a-real-key'}
  });
  assert.equal(record.event,'social.publish_attempt');
  assert.equal(record.actorType,'worker');
  assert.deepEqual(record.details,{platform:'instagram',apiKey:'[REDACTED]'});
  assert.ok(Number.isFinite(Date.parse(record.timestamp)));
  assert.throws(()=>createAuditRecord({event:'',actorType:'worker',entityType:'task',entityId:'1',details:{}}),/AUDIT_EVENT_INVALID/);
});

test('audit data bounds depth, collection size and unstructured PII',()=>{
  const deep={a:{b:{c:{d:{e:{f:{g:'hidden'}}}}}}};
  assert.equal(JSON.stringify(redactAuditData(deep)).includes('hidden'),false);
  assert.equal(JSON.stringify(redactAuditData({message:'contact person@example.test using Bearer abc.def'})).includes('person@example.test'),false);
  assert.equal((redactAuditData({value:'x'.repeat(3000)}) as {value:string}).value.length,2000);
});
