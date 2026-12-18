import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MEDIA_DIMENSIONS,validateMediaMetadata} from '../media/mediaPipeline.ts';

test('media export dimensions are exact for all supported ratios',()=>{
  assert.deepEqual(MEDIA_DIMENSIONS['9:16'],{width:1080,height:1920});
  assert.deepEqual(MEDIA_DIMENSIONS['16:9'],{width:1920,height:1080});
  assert.deepEqual(MEDIA_DIMENSIONS['1:1'],{width:1080,height:1080});
  assert.deepEqual(MEDIA_DIMENSIONS['4:5'],{width:1080,height:1350});
});
test('media QA rejects wrong dimensions, missing audio and sync mismatch',()=>{
  const expected=MEDIA_DIMENSIONS['9:16'];
  assert.deepEqual(validateMediaMetadata({
    ...expected,codec:'h264',duration:30,audioCodec:'aac',audioDuration:30.2
  },expected,30),[]);
  const failed=validateMediaMetadata({
    width:720,height:1280,codec:'vp9',duration:30,audioCodec:undefined,audioDuration:8
  },expected,30);
  assert.ok(failed.includes('RESOLUTION_OR_ASPECT_MISMATCH'));
  assert.ok(failed.includes('VIDEO_CODEC_NOT_H264'));
  assert.ok(failed.includes('AUDIO_STREAM_MISSING'));
  assert.ok(failed.includes('AUDIO_VIDEO_SYNC_MISMATCH'));
});
