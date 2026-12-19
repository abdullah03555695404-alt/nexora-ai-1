import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readBoundedMediaJson} from '../media/mediaConnectors.ts';

test('media provider JSON response is size-bounded before parsing',async()=>{
 const ok=new Response(JSON.stringify({data:Buffer.from('safe-bytes').toString('base64'),mimeType:'image/png'}),{headers:{'content-type':'application/json'}});
 const parsed=await readBoundedMediaJson(ok,1024);
 assert.equal(parsed.mimeType,'image/png');
 const oversized=new Response('x'.repeat(10000),{headers:{'content-length':'10000'}});
 await assert.rejects(()=>readBoundedMediaJson(oversized,1024),/MEDIA_PROVIDER_RESPONSE_TOO_LARGE/);
});
