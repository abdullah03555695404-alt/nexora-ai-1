import assert from 'node:assert/strict';
import {describe,it} from 'node:test';
import {normalizeQueueStatus,queueStatusToLegacy} from '../agents/queueStatus.ts';
describe('shared queue status contract',()=>{
 it('normalizes legacy aliases to the canonical vocabulary',()=>{
  assert.equal(normalizeQueueStatus('leased'),'running');
  assert.equal(normalizeQueueStatus('retry'),'retry_wait');
  assert.equal(normalizeQueueStatus('done'),'succeeded');
  assert.equal(normalizeQueueStatus('dead-letter'),'dead_letter');
  assert.equal(normalizeQueueStatus('blocked'),'dead_letter');
  assert.equal(normalizeQueueStatus('retry'),'retry_wait');
 });
 it('rejects unknown values and maps pending for legacy workers',()=>{
  assert.throws(()=>normalizeQueueStatus('unknown'),/QUEUE_STATUS_INVALID/);
  assert.equal(queueStatusToLegacy('pending'),'queued');
 });
});
