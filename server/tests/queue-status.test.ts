import assert from 'node:assert/strict';
import {describe,it} from 'node:test';
import {normalizeQueueStatus,queueStatusToLegacy,socialStatusToQueueStatus} from '../agents/queueStatus.ts';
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


describe('social publishing to canonical queue mapping',()=>{
 it('maps pre-publish states to queued and active publishing to running',()=>{
  for(const status of ['pending','queued','approved'] as const)
   assert.equal(socialStatusToQueueStatus(status),'queued');
  assert.equal(socialStatusToQueueStatus('publishing'),'running');
 });
 it('maps published to succeeded and blocked to dead letter',()=>{
  assert.equal(socialStatusToQueueStatus('published'),'succeeded');
  assert.equal(socialStatusToQueueStatus('blocked'),'dead_letter');
 });
 it('maps failed posts to retry_wait until the attempt budget is exhausted',()=>{
  assert.equal(socialStatusToQueueStatus('failed',{attempts:2,maxAttempts:5}),'retry_wait');
  assert.equal(socialStatusToQueueStatus('failed',{attempts:5,maxAttempts:5}),'dead_letter');
 });
 it('rejects invalid attempt counts',()=>{
  assert.throws(()=>socialStatusToQueueStatus('failed',{attempts:-1,maxAttempts:5}),/SOCIAL_QUEUE_ATTEMPT_COUNT_INVALID/);
  assert.throws(()=>socialStatusToQueueStatus('failed',{attempts:1,maxAttempts:0}),/SOCIAL_QUEUE_ATTEMPT_COUNT_INVALID/);
 });
});
