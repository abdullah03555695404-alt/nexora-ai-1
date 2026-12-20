import test from 'node:test';
import assert from 'node:assert/strict';
import {createRateLimitGuard} from '../middleware/rateLimit.ts';

test('rate limit allows requests up to the scoped limit and blocks the next request',()=>{
  let now=1000;
  const guard=createRateLimitGuard({limit:2,windowMs:1000,now:()=>now});
  assert.deepEqual(guard.consume('user-1:agent-1:instagram'),{allowed:true,limit:2,remaining:1,resetAt:2000,retryAfterMs:0});
  assert.equal(guard.consume('user-1:agent-1:instagram').allowed,true);
  const blocked=guard.consume('user-1:agent-1:instagram');
  assert.equal(blocked.allowed,false);
  assert.equal(blocked.remaining,0);
  assert.equal(blocked.retryAfterMs,1000);
});

test('rate limit windows expire and scopes remain isolated',()=>{
  let now=1000;
  const guard=createRateLimitGuard({limit:1,windowMs:500,now:()=>now});
  assert.equal(guard.consume('user-a:instagram').allowed,true);
  assert.equal(guard.consume('user-b:instagram').allowed,true);
  assert.equal(guard.consume('user-a:instagram').allowed,false);
  now=1500;
  assert.equal(guard.consume('user-a:instagram').allowed,true);
});

test('rate limit rejects invalid configuration and keys',()=>{
  assert.throws(()=>createRateLimitGuard({limit:0,windowMs:1000}),/RATE_LIMIT_CONFIG_INVALID/);
  const guard=createRateLimitGuard({limit:1,windowMs:1000});
  assert.throws(()=>guard.consume(''),/RATE_LIMIT_KEY_INVALID/);
  assert.throws(()=>guard.consume('x'.repeat(257)),/RATE_LIMIT_KEY_INVALID/);
});

test('rate limit uses retry-after from the oldest request in the window',()=>{
  let now=5000;
  const guard=createRateLimitGuard({limit:2,windowMs:2000,now:()=>now});
  guard.consume('scope');now=5500;guard.consume('scope');
  const blocked=guard.consume('scope');
  assert.equal(blocked.retryAfterMs,2000);
  now=7000;
  assert.equal(guard.consume('scope').allowed,true);
});
