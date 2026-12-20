import test from 'node:test';
import assert from 'node:assert/strict';
import {readFacebookOAuthConfig} from '../social/facebookOAuthConfig.ts';

const validEnv={
  FB_APP_ID:'app-id-placeholder',
  FB_APP_SECRET:'app-secret-placeholder',
  FB_PAGE_ID:'page-id-placeholder',
  PUBLIC_BASE_URL:'https://nexora.example.test',
  FB_TOKEN_ENCRYPTION_KEY:'11'.repeat(32),
  FB_GRAPH_API_VERSION:'v27.0'
};

test('Facebook OAuth config resolves placeholder environment values without exposing secrets',()=>{
  const config=readFacebookOAuthConfig(validEnv);
  assert.equal(config.appId,'app-id-placeholder');
  assert.equal(config.pageId,'page-id-placeholder');
  assert.equal(config.graphApiVersion,'v27.0');
  assert.equal(config.redirectUri,'https://nexora.example.test/api/social/facebook/oauth/callback');
  assert.equal(config.encryptionKey.length,32);
  assert.equal(JSON.stringify(config).includes('app-secret-placeholder'),false);
});

test('Facebook OAuth config fails closed when any required environment value is missing',()=>{
  for(const key of ['FB_APP_ID','FB_APP_SECRET','FB_PAGE_ID','PUBLIC_BASE_URL','FB_TOKEN_ENCRYPTION_KEY']){
    const env={...validEnv};
    delete env[key as keyof typeof env];
    assert.throws(()=>readFacebookOAuthConfig(env),/FACEBOOK_OAUTH_CONFIGURATION_MISSING/);
  }
});

test('Facebook OAuth config rejects weak encryption keys and unsafe public origins',()=>{
  assert.throws(()=>readFacebookOAuthConfig({...validEnv,FB_TOKEN_ENCRYPTION_KEY:'short'}),/FB_TOKEN_ENCRYPTION_KEY_MUST_BE_32_BYTES/);
  assert.throws(()=>readFacebookOAuthConfig({...validEnv,PUBLIC_BASE_URL:'http://public.example.test'}),/PUBLIC_BASE_URL_MUST_USE_HTTPS/);
  assert.throws(()=>readFacebookOAuthConfig({...validEnv,FB_GRAPH_API_VERSION:'latest'}),/FACEBOOK_GRAPH_API_VERSION_INVALID/);
});

test('localhost HTTP is permitted for local callback development only',()=>{
  const config=readFacebookOAuthConfig({...validEnv,PUBLIC_BASE_URL:'http://localhost:3000'});
  assert.equal(new URL(config.redirectUri).origin,'http://localhost:3000');
});
