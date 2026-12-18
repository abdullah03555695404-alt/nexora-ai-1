import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MEDIA_DIMENSIONS} from '../media/mediaPipeline.ts';

test('media export dimensions are exact for all supported ratios',()=>{
  assert.deepEqual(MEDIA_DIMENSIONS['9:16'],{width:1080,height:1920});
  assert.deepEqual(MEDIA_DIMENSIONS['16:9'],{width:1920,height:1080});
  assert.deepEqual(MEDIA_DIMENSIONS['1:1'],{width:1080,height:1080});
  assert.deepEqual(MEDIA_DIMENSIONS['4:5'],{width:1080,height:1350});
});
