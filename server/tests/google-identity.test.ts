import assert from 'node:assert/strict';
import {test} from 'node:test';
import {verifyGoogleIdToken} from '../auth/googleIdentity.ts';

const now=1_800_000_000_000;
const claims={
  aud:'nexora-client-id',iss:'https://accounts.google.com',sub:'google-subject-123',
  email:'User@example.com',email_verified:true,name:'Test User',exp:String(now/1000+3600)
};
function response(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});}

test('Google ID token accepts valid server-verified claims and normalizes email',async()=>{
  const identity=await verifyGoogleIdToken('a'.repeat(32),'nexora-client-id',{
    now:()=>now,fetcher:async()=>response(claims)
  });
  assert.deepEqual(identity,{sub:'google-subject-123',email:'user@example.com',name:'Test User'});
});

test('Google ID token rejects a different audience',async()=>{
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),'another-client',{
    now:()=>now,fetcher:async()=>response(claims)
  }),/GOOGLE_ID_TOKEN_AUDIENCE_MISMATCH/);
});

test('Google ID token rejects expired tokens and unverified email',async()=>{
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),'nexora-client-id',{
    now:()=>now,fetcher:async()=>response({...claims,exp:String(now/1000-1)})
  }),/GOOGLE_ID_TOKEN_EXPIRED/);
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),'nexora-client-id',{
    now:()=>now,fetcher:async()=>response({...claims,email_verified:false})
  }),/GOOGLE_ID_TOKEN_CLAIMS_INVALID/);
});

test('Google ID token rejects invalid issuer and malformed provider response',async()=>{
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),'nexora-client-id',{
    now:()=>now,fetcher:async()=>response({...claims,iss:'attacker.example'})
  }),/GOOGLE_ID_TOKEN_ISSUER_INVALID/);
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),'nexora-client-id',{
    now:()=>now,fetcher:async()=>new Response('not-json')
  }),/GOOGLE_IDENTITY_PROVIDER_INVALID_RESPONSE/);
});

test('Google ID token fails closed on provider outage and missing configuration',async()=>{
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),'nexora-client-id',{
    fetcher:async()=>{throw new Error('offline');}
  }),/GOOGLE_IDENTITY_PROVIDER_UNAVAILABLE/);
  await assert.rejects(()=>verifyGoogleIdToken('a'.repeat(32),''),/GOOGLE_CLIENT_ID_NOT_CONFIGURED/);
});
