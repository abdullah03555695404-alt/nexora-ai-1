import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizeEmail,normalizeDisplayName,validatePassword,boundedInteger} from '../security/inputValidation.ts';
import {redactText,redactValue} from '../security/redact.ts';
import {validateEnvironment} from '../config/validateEnvironment.ts';
import {retryTransient} from '../utils/retry.ts';
test('input validators normalize safe values and reject malformed input',()=>{
  assert.deepEqual(normalizeEmail('  TEST@example.com '),{ok:true,value:'test@example.com'});
  assert.equal(normalizeEmail('not-an-email').ok,false);
  assert.deepEqual(normalizeDisplayName('  Test User  '),{ok:true,value:'Test User'});
  assert.equal(validatePassword('short').ok,false);
  assert.deepEqual(boundedInteger('5',1,10),{ok:true,value:5});
});
test('redaction masks credential fields and bearer tokens',()=>{
  const safe=redactValue({password:'private',Authorization:'Bearer abc.def',nested:{email:'person@example.com'}});
  assert.equal((safe as any).password,'[REDACTED]');
  assert.equal((safe as any).Authorization,'[REDACTED]');
  assert.equal((safe as any).nested.email,'[EMAIL_REDACTED]');
  assert.equal(redactText('Bearer abc.def'),'Bearer [REDACTED]');
});
test('environment validator reports variable names only',()=>{
  const result=validateEnvironment({DATABASE_URL:'not-a-url',PG_POOL_MAX:'999'},{postgresAuthEnabled:true});
  assert.deepEqual(result.missing,[]);
  assert.deepEqual(result.invalid,['DATABASE_URL','PG_POOL_MAX']);
  assert.equal(JSON.stringify(result).includes('not-a-url'),false);
});
test('retry helper retries only explicitly transient failures with bounded delay',async()=>{
  let calls=0;const delays:number[]=[];
  const value=await retryTransient(async()=>{calls++;if(calls<3)throw {code:'08006'};return 'ok';},{attempts:3,baseDelayMs:50,random:()=>0,sleep:async ms=>{delays.push(ms);}});
  assert.equal(value,'ok');assert.equal(calls,3);assert.deepEqual(delays,[25,50]);
});
