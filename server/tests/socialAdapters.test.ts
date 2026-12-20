import test from 'node:test';
import assert from 'node:assert/strict';
import {createMockSocialAdapters,publishWithRetry,type SocialAdapter} from '../social/socialAdapters.ts';
import type {SocialPlatform} from '../social/socialPosting.ts';

const platforms:SocialPlatform[]=['youtube','tiktok','instagram','facebook','x'];

test('mock adapters format valid platform-specific receipts for every supported platform',async()=>{
  const adapters=createMockSocialAdapters();
  for(const platform of platforms){
    const adapter=adapters[platform]!;
    const receipt=await adapter.publish({id:'post-123',platform,content:{text:'Hello from NEXORA'}});
    assert.ok(receipt.externalPostId.length>0);
    assert.equal(new URL(receipt.url).protocol,'https:');
    assert.equal(await adapter.verify(receipt.url),true);
  }
});

test('mock adapter rejects mismatched platform payloads and verifies only its own host',async()=>{
  const adapter=createMockSocialAdapters().instagram!;
  await assert.rejects(()=>adapter.publish({id:'p1',platform:'x',content:{text:'hello'}}),/SOCIAL_ADAPTER_PLATFORM_MISMATCH/);
  assert.equal(await adapter.verify('https://example.test/post/1'),false);
});

test('publishWithRetry backs off after rate-limit responses and then succeeds',async()=>{
  let attempts=0;
  const waits:number[]=[];
  const adapter:SocialAdapter={
    async publish(input){
      attempts++;
      if(attempts===1){const error=new Error('rate limited') as Error&{retryAfterMs:number};error.retryAfterMs=700;throw error;}
      return {externalPostId:input.id,url:'https://www.instagram.com/p/mock-1'};
    },
    async verify(){return true;}
  };
  const result=await publishWithRetry(adapter,{id:'p1',platform:'instagram',content:{text:'hello'}},{
    maxAttempts:3,baseDelayMs:100,maxDelayMs:1000,sleep:async ms=>{waits.push(ms);}
  });
  assert.equal(attempts,2);
  assert.deepEqual(waits,[700]);
  assert.equal(result.externalPostId,'p1');
});

test('publishWithRetry caps exponential delay and stops at max attempts',async()=>{
  let attempts=0;
  const waits:number[]=[];
  const adapter:SocialAdapter={
    async publish(){attempts++;throw new Error('temporary provider error');},
    async verify(){return false;}
  };
  await assert.rejects(()=>publishWithRetry(adapter,{id:'p2',platform:'x',content:{text:'hello'}},{
    maxAttempts:3,baseDelayMs:500,maxDelayMs:700,sleep:async ms=>{waits.push(ms);}
  }),/temporary provider error/);
  assert.equal(attempts,3);
  assert.deepEqual(waits,[500,700]);
});

test('publishWithRetry validates receipt and verification before returning',async()=>{
  const adapter:SocialAdapter={
    async publish(){return {externalPostId:'p3',url:'https://attacker.example.test/post/3'};},
    async verify(){return true;}
  };
  await assert.rejects(()=>publishWithRetry(adapter,{id:'p3',platform:'instagram',content:{text:'hello'}}),/PUBLISHED_URL_VERIFICATION_FAILED/);
});

test('publishWithRetry honors an already-aborted signal without publishing',async()=>{
  let attempts=0;
  const controller=new AbortController();
  controller.abort();
  const adapter:SocialAdapter={
    async publish(){attempts++;return {externalPostId:'p4',url:'https://x.com/status/4'};},
    async verify(){return true;}
  };
  await assert.rejects(()=>publishWithRetry(adapter,{id:'p4',platform:'x',content:{text:'hello'}},{signal:controller.signal}),/SOCIAL_PUBLISH_ABORTED/);
  assert.equal(attempts,0);
});
