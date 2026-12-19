import assert from 'node:assert/strict';
import {test} from 'node:test';
import {env} from '../config/env.ts';
import {attachAuth,type AuthedRequest} from '../middleware/auth.ts';

test('PostgreSQL middleware fails closed when session secret is not configured',async()=>{
  const previousUrl=process.env.DATABASE_URL,previousSecret=env.sessionSecret;
  process.env.DATABASE_URL='postgresql://localhost/nexora_test';
  env.sessionSecret='';
  let status=0,body:unknown,nextCalled=false;
  const res={
    status(code:number){status=code;return this;},
    json(value:unknown){body=value;return this;},
  };
  const req={
    headers:{authorization:'Bearer '+ 'a'.repeat(64),cookie:undefined},
    ip:'127.0.0.1',
    socket:{remoteAddress:'127.0.0.1'},
  } as unknown as AuthedRequest;
  try{
    await attachAuth(req,res as never,(()=>{nextCalled=true;}) as never);
    assert.equal(status,503);
    assert.equal(nextCalled,false);
    assert.deepEqual(body,{error:'Authentication storage is not configured.'});
  }finally{
    env.sessionSecret=previousSecret;
    if(previousUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=previousUrl;
  }
});
