import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePublishReceipt,validateScheduleTime} from '../social/socialPublishing.ts';

test('schedule time accepts valid future ISO timestamps within one year',()=>{
  const now=1_800_000_000_000;
  assert.equal(validateScheduleTime(new Date(now+60_000).toISOString(),now),new Date(now+60_000).toISOString());
});
test('schedule time rejects invalid, past, and excessively distant values',()=>{
  const now=1_800_000_000_000;
  for(const value of ['not-a-date',new Date(now-120_000).toISOString(),new Date(now+366*86400_000).toISOString()])
    assert.throws(()=>validateScheduleTime(value,now),/SCHEDULE_TIME_OUT_OF_RANGE/);
});
test('publish receipt accepts only HTTPS URLs on the platform host allowlist',()=>{
  assert.equal(validatePublishReceipt('instagram',{externalPostId:'p1',url:'https://www.instagram.com/p/abc'}).hostname,'www.instagram.com');
  assert.throws(()=>validatePublishReceipt('instagram',{externalPostId:'p1',url:'https://instagram.com.attacker.example/p/abc'}),/PUBLISHED_URL_VERIFICATION_FAILED/);
  assert.throws(()=>validatePublishReceipt('x',{externalPostId:'p1',url:'http://x.com/status/1'}),/PUBLISHED_URL_VERIFICATION_FAILED/);
});
test('publish receipt rejects missing identifiers and unsupported platforms',()=>{
  assert.throws(()=>validatePublishReceipt('facebook',{externalPostId:'',url:'https://facebook.com/p/1'}),/PUBLISHED_URL_VERIFICATION_FAILED/);
  assert.throws(()=>validatePublishReceipt('unknown',{externalPostId:'1',url:'https://example.com'}),/PUBLISHED_URL_VERIFICATION_FAILED/);
});
