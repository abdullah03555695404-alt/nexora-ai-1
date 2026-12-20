import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePlayStoreReleaseMetadata} from '../release/playStoreMetadata.ts';

const valid={versionCode:42,versionName:'1.4.2',changelog:'Improved stability, fixed sign-in issues, and enhanced accessibility.'};

test('Play Store metadata accepts a valid release candidate without publishing',()=>{
  const result=validatePlayStoreReleaseMetadata(valid);
  assert.equal(result.versionCode,42);
  assert.equal(result.versionName,'1.4.2');
  assert.equal(result.changelog,valid.changelog);
});

test('Play Store metadata rejects invalid or non-increasing version codes',()=>{
  for(const versionCode of [0,-1,1.5,NaN,Infinity])assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,versionCode}),/PLAY_STORE_VERSION_CODE_INVALID/);
  assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,previousVersionCode:42}),/PLAY_STORE_VERSION_CODE_NOT_INCREASING/);
});

test('Play Store metadata validates version names and changelog formatting',()=>{
  assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,versionName:'latest'}),/PLAY_STORE_VERSION_NAME_INVALID/);
  assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,changelog:'short'}),/PLAY_STORE_CHANGELOG_INVALID/);
  assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,changelog:'x'.repeat(501)}),/PLAY_STORE_CHANGELOG_INVALID/);
});

test('Play Store metadata blocks unsafe policy claims and markup',()=>{
  assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,changelog:'Guaranteed cure for every disease.'}),/PLAY_STORE_CHANGELOG_POLICY_REVIEW/);
  assert.throws(()=>validatePlayStoreReleaseMetadata({...valid,changelog:'<script>alert(1)</script> Improved app.'}),/PLAY_STORE_CHANGELOG_INVALID/);
});
