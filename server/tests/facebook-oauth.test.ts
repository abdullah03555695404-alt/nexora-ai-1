import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes} from 'node:crypto';
import {encryptFacebookToken,decryptFacebookToken} from '../social/facebookOAuth.ts';

test('Facebook token AES-256-GCM round trip and tamper rejection',()=>{
 const key=randomBytes(32),token='test-page-token-not-real';
 const encrypted=encryptFacebookToken(token,key);
 assert.equal(decryptFacebookToken({ciphertext:encrypted.ciphertext,iv:encrypted.iv,authTag:encrypted.authTag},key),token);
 assert.throws(()=>decryptFacebookToken({ciphertext:encrypted.ciphertext,iv:encrypted.iv,authTag:Buffer.alloc(16).toString('base64')},key));
 assert.throws(()=>encryptFacebookToken('',key),/FACEBOOK_TOKEN_INVALID/);
});
