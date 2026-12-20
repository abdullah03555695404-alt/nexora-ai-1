import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import {generateMediaArtifact,readBoundedMediaJson,validateMediaPayload} from '../media/mediaConnectors.ts';

const keys=['NEXORA_IMAGE_CONNECTORS','NEXORA_IMAGE_PRIMARY_URL','NEXORA_IMAGE_PRIMARY_API_KEY',
 'NEXORA_IMAGE_SECONDARY_URL','NEXORA_IMAGE_SECONDARY_API_KEY'] as const;
const old=new Map(keys.map(key=>[key,process.env[key]]));
const originalFetch=globalThis.fetch;
afterEach(()=>{
 for(const key of keys){const value=old.get(key);if(value===undefined)delete process.env[key];else process.env[key]=value;}
 globalThis.fetch=originalFetch;
});

test('media provider JSON response is size-bounded before parsing',async()=>{
 const ok=new Response(JSON.stringify({data:Buffer.from('safe-bytes').toString('base64'),mimeType:'image/png'}),{headers:{'content-type':'application/json'}});
 const parsed=await readBoundedMediaJson(ok,1024);
 assert.equal(parsed.mimeType,'image/png');
 const oversized=new Response('x'.repeat(100000));
 await assert.rejects(()=>readBoundedMediaJson(oversized,1024),/MEDIA_PROVIDER_RESPONSE_TOO_LARGE/);
});

test('media MIME, file signature and byte-size checks reject unsafe artifacts',()=>{
 const valid=new Uint8Array(24);valid.set([137,80,78,71]);
 assert.equal(validateMediaPayload('image','image/png',valid,1024),'image/png');
 assert.throws(()=>validateMediaPayload('image','text/html',valid,1024),/MEDIA_PROVIDER_MIME_NOT_ALLOWED/);
 assert.throws(()=>validateMediaPayload('image','image/png',new Uint8Array(24),1024),/MEDIA_PROVIDER_FILE_SIGNATURE_MISMATCH/);
 assert.throws(()=>validateMediaPayload('image','image/png',valid,16),/MEDIA_PROVIDER_SIZE_OUT_OF_RANGE/);
});

test('media connector falls back to the next provider after a non-retryable primary failure',async()=>{
 process.env.NEXORA_IMAGE_CONNECTORS='primary,secondary';
 process.env.NEXORA_IMAGE_PRIMARY_URL='https://primary.example/generate';
 process.env.NEXORA_IMAGE_PRIMARY_API_KEY='primary-test-key';
 process.env.NEXORA_IMAGE_SECONDARY_URL='https://secondary.example/generate';
 process.env.NEXORA_IMAGE_SECONDARY_API_KEY='secondary-test-key';
 const calls:string[]=[];
 const bytes=new Uint8Array(24);bytes.set([137,80,78,71]);
 globalThis.fetch=(async(input:RequestInfo|URL)=>{
  const url=String(input);calls.push(url);
  if(url.includes('primary.example'))return new Response(JSON.stringify({error:'not supported'}),{status:400});
  return new Response(JSON.stringify({data:Buffer.from(bytes).toString('base64'),mimeType:'image/png',metadata:{width:512,height:512}}),{status:200,headers:{'content-type':'application/json'}});
 }) as typeof fetch;
 const artifact=await generateMediaArtifact({
  kind:'image',prompt:'Create a neutral test image',signal:new AbortController().signal,
  store:{async put(){return {url:'https://cdn.example/nexora-test.png'};}}
 });
 assert.equal(artifact.provider,'secondary');
 assert.equal(artifact.mimeType,'image/png');
 assert.deepEqual(calls,['https://primary.example/generate','https://secondary.example/generate']);
});
