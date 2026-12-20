import test from 'node:test';
import assert from 'node:assert/strict';
import {validateMediaMetadata} from '../media/mediaContracts.ts';

test('video contract accepts valid resolution, duration, aspect ratio, thumbnail and caption',()=>{
  const result=validateMediaMetadata('video',{
    width:1920,height:1080,durationSeconds:42,aspectRatio:16/9,
    thumbnailMimeType:'image/jpeg',thumbnailSizeBytes:120000,caption:'A clear product demonstration'
  });
  assert.equal(result.aspectRatio,16/9);
  assert.equal(result.durationSeconds,42);
  assert.equal(result.thumbnailMimeType,'image/jpeg');
});

test('video contract rejects missing or excessive duration and invalid resolution',()=>{
  for(const metadata of [
    {width:1920,height:1080},
    {durationSeconds:10},
    {width:1920,height:1080,durationSeconds:0},
    {width:1920,height:1080,durationSeconds:3601},
    {width:0,height:1080,durationSeconds:20},
    {width:1920,height:1080,durationSeconds:20,aspectRatio:4}
  ])assert.throws(()=>validateMediaMetadata('video',metadata),/MEDIA_METADATA_/);
});

test('thumbnail format and size are constrained',()=>{
  assert.throws(()=>validateMediaMetadata('video',{width:1280,height:720,durationSeconds:10,thumbnailMimeType:'image/svg+xml',thumbnailSizeBytes:100}),/MEDIA_METADATA_THUMBNAIL_INVALID/);
  assert.throws(()=>validateMediaMetadata('video',{width:1280,height:720,durationSeconds:10,thumbnailMimeType:'image/png',thumbnailSizeBytes:6*1024*1024}),/MEDIA_METADATA_THUMBNAIL_INVALID/);
});

test('captions are bounded and reject control characters',()=>{
  assert.throws(()=>validateMediaMetadata('video',{width:1280,height:720,durationSeconds:10,caption:'x'.repeat(2201)}),/MEDIA_METADATA_CAPTION_INVALID/);
  assert.throws(()=>validateMediaMetadata('video',{width:1280,height:720,durationSeconds:10,caption:'hello\u0000world'}),/MEDIA_METADATA_CAPTION_INVALID/);
});

test('image and audio contracts enforce their respective metadata rules',()=>{
  assert.equal(validateMediaMetadata('image',{width:1024,height:1024}).width,1024);
  assert.throws(()=>validateMediaMetadata('audio',{durationSeconds:0}),/MEDIA_METADATA_DURATION_INVALID/);
  assert.throws(()=>validateMediaMetadata('image',{width:10,height:10}),/MEDIA_METADATA_RESOLUTION_INVALID/);
});
