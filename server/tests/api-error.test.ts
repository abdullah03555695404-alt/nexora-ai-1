import assert from 'node:assert/strict';
import {test} from 'node:test';
import {apiError} from '../utils/apiError.ts';
test('API error envelope is stable and sanitizes control characters',()=>{
  assert.deepEqual(apiError(401,'AUTH_REQUIRED','Sign in first.','req-1'),{status:401,body:{error:{code:'AUTH_REQUIRED',message:'Sign in first.',correlationId:'req-1'}}});
  assert.equal(apiError(999,'bad code','bad\nrequest').status,500);
  assert.equal(apiError(400,'bad code','bad\nrequest').body.error.code,'INTERNAL_ERROR');
  assert.equal(apiError(400,'BAD_INPUT','bad\nrequest').body.error.message,'bad request');
});
