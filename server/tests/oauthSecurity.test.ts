import test from 'node:test';
import assert from 'node:assert/strict';
import {decryptOAuthToken,encryptOAuthToken,signOAuthState,verifyOAuthState} from '../social/oauthSecurity.ts';

const key=Buffer.alloc(32,7);
test('OAuth token encryption round-trips with authenticated AES-256-GCM',()=>{
  const encrypted=encryptOAuthToken('access-token-example',key);
  assert.notEqual(encrypted.ciphertext,'access-token-example');
  assert.equal(decryptOAuthToken(encrypted,key),'access-token-example');
});
test('OAuth token decryption rejects tampering and invalid key sizes',()=>{
  const encrypted=encryptOAuthToken('secret',key);
  assert.throws(()=>decryptOAuthToken({...encrypted,ciphertext:Buffer.alloc(20,1).toString('base64')},key));
  assert.throws(()=>encryptOAuthToken('secret',Buffer.alloc(16)));
});
test('OAuth state is signed, expires, and rejects signature tampering',()=>{
  const now=1_800_000_000_000;
  const state=signOAuthState({subject:'user-1',nonce:'nonce-1'},'test-secret',now);
  assert.equal(state.includes('user-1'),false);
  assert.deepEqual(verifyOAuthState(state,'test-secret',now),{subject:'user-1',nonce:'nonce-1',issuedAt:now});
  assert.throws(()=>verifyOAuthState(state,'wrong-secret',now),/OAUTH_STATE_INVALID/);
  assert.throws(()=>verifyOAuthState(state,'test-secret',now+601_000),/OAUTH_STATE_EXPIRED/);
});
test('OAuth state rejects malformed and future-issued values',()=>{
  assert.throws(()=>verifyOAuthState('not-a-state','test-secret'),/OAUTH_STATE_INVALID/);
  const now=1_800_000_000_000;
  const future=signOAuthState({subject:'user-1',nonce:'nonce-2'},'test-secret',now+60_000);
  assert.throws(()=>verifyOAuthState(future,'test-secret',now),/OAUTH_STATE_INVALID/);
});

test('OAuth state refuses weak signing secrets on creation and verification',()=>{
  assert.throws(()=>signOAuthState({subject:'user-1',nonce:'nonce'},'short'),/OAUTH_STATE_INPUT_INVALID/);
  assert.throws(()=>verifyOAuthState('opaque.state.value','short'),/OAUTH_STATE_INVALID/);
});
