import {createHash} from 'node:crypto';
import {validateMediaMetadata} from './mediaContracts.ts';

export type MediaKind='image'|'audio'|'video';
export interface MediaArtifact {
  provider:string;model:string;kind:MediaKind;url:string;mimeType:string;
  sizeBytes:number;sha256?:string;width?:number;height?:number;durationSeconds?:number;
  metadata:Record<string,unknown>;createdAt:string;
}
export interface MediaConnector {
  id:string;kind:MediaKind;endpoint:string;apiKey:string;model:string;
  maxBytes:number;timeoutMs:number;
}
export interface MediaStore {
  put(input:{kind:MediaKind;bytes:Uint8Array;mimeType:string;filename:string;metadata:Record<string,unknown>}):Promise<{url:string;key?:string}>;
}
const MIME:Record<MediaKind,Set<string>>={
 image:new Set(['image/png','image/jpeg','image/webp']),
 audio:new Set(['audio/mpeg','audio/wav','audio/ogg','audio/mp4']),
 video:new Set(['video/mp4','video/webm'])
};
const MAGIC:Record<string,(b:Uint8Array)=>boolean>={
 'image/png':b=>b.length>8&&b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71,
 'image/jpeg':b=>b.length>3&&b[0]===255&&b[1]===216&&b[2]===255,
 'image/webp':b=>b.length>12&&String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP',
 'audio/wav':b=>b.length>12&&String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WAVE',
 'audio/ogg':b=>b.length>4&&String.fromCharCode(...b.slice(0,4))==='OggS',
 'audio/mpeg':b=>b.length>3&&(b[0]===73&&b[1]===68&&b[2]===51||b[0]===255&&(b[1]&224)===224),
 'video/mp4':b=>b.length>12&&String.fromCharCode(...b.slice(4,8))==='ftyp',
 'video/webm':b=>b.length>4&&b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163
};
const delay=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function retryAfter(response:Response):number{
 const raw=response.headers.get('retry-after');if(!raw)return 0;
 const seconds=Number(raw);return Number.isFinite(seconds)?Math.max(0,Math.min(30000,seconds*1000)):Math.max(0,Math.min(30000,Date.parse(raw)-Date.now()));
}
function validateEndpoint(raw:string){
 const url=new URL(raw);
 if(url.protocol!=='https:'||url.username||url.password)throw new Error('MEDIA_CONNECTOR_ENDPOINT_MUST_BE_HTTPS');
 const host=url.hostname.toLowerCase();
 if(host==='localhost'||host.endsWith('.local')||host.endsWith('.internal')||host==='127.0.0.1'||host==='::1'||host.startsWith('10.')||host.startsWith('192.168.')||host.startsWith('169.254.')||/^172\.(1[6-9]|2\d|3[01])\./.test(host))throw new Error('MEDIA_CONNECTOR_PRIVATE_HOST_BLOCKED');
 return url.toString();
}
export function configuredMediaConnectors(kind:MediaKind):MediaConnector[]{
 const prefix=kind.toUpperCase();
 const list=(process.env[`NEXORA_${prefix}_CONNECTORS`]||'').split(',').map(x=>x.trim()).filter(Boolean);
 return list.slice(0,3).map((id,index)=>{
   const key=id.toUpperCase().replace(/[^A-Z0-9_]/g,'');
   const endpoint=process.env[`NEXORA_${prefix}_${key}_URL`]||'';
   const apiKey=process.env[`NEXORA_${prefix}_${key}_API_KEY`]||'';
   if(!endpoint||!apiKey)throw new Error(`MEDIA_CONNECTOR_${kind.toUpperCase()}_${index+1}_INCOMPLETE`);
   return {id,kind,endpoint:validateEndpoint(endpoint),apiKey,model:process.env[`NEXORA_${prefix}_${key}_MODEL`]||'default',
     maxBytes:kind==='video'?100*1024*1024:kind==='audio'?30*1024*1024:15*1024*1024,timeoutMs:kind==='video'?600000:180000};
 });
}
export function validateMediaPayload(kind:MediaKind,mimeType:string,bytes:Uint8Array,maxBytes:number):string{
 const mime=mimeType.toLowerCase().split(';')[0].trim();
 if(!MIME[kind].has(mime))throw new Error('MEDIA_PROVIDER_MIME_NOT_ALLOWED');
 if(bytes.length<16||bytes.length>maxBytes)throw new Error('MEDIA_PROVIDER_SIZE_OUT_OF_RANGE');
 if(!MAGIC[mime]?.(bytes))throw new Error('MEDIA_PROVIDER_FILE_SIGNATURE_MISMATCH');
 return mime;
}
export async function readBoundedMediaJson(response:Response,maxBytes:number):Promise<{data?:string;mimeType?:string;metadata?:Record<string,unknown>}>{
 const limit=Math.max(1024,Math.min(150*1024*1024,Math.ceil(maxBytes*1.5)+65536));
 const declared=Number(response.headers.get('content-length')||0);
 if(declared>limit)throw new Error('MEDIA_PROVIDER_RESPONSE_TOO_LARGE');
 const reader=response.body?.getReader();
 if(!reader)throw new Error('MEDIA_PROVIDER_EMPTY_RESPONSE');
 const chunks:Uint8Array[]=[];let total=0;
 try{
  while(true){
   const part=await reader.read();if(part.done)break;
   total+=part.value.byteLength;
   if(total>limit){await reader.cancel();throw new Error('MEDIA_PROVIDER_RESPONSE_TOO_LARGE');}
   chunks.push(part.value);
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 try{return JSON.parse(new TextDecoder().decode(bytes)) as {data?:string;mimeType?:string;metadata?:Record<string,unknown>};}
 catch{throw new Error('MEDIA_PROVIDER_INVALID_RESPONSE');}
}
async function invoke(connector:MediaConnector,prompt:string,signal:AbortSignal):Promise<{bytes:Uint8Array;mimeType:string;metadata:Record<string,unknown>}>{
 const controller=new AbortController();const abort=()=>controller.abort(signal.reason);
 signal.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>controller.abort(new Error('MEDIA_PROVIDER_TIMEOUT')),connector.timeoutMs);
 try{
  const response=await fetch(connector.endpoint,{method:'POST',headers:{Authorization:`Bearer ${connector.apiKey}`,'Content-Type':'application/json'},
    body:JSON.stringify({prompt,model:connector.model,kind:connector.kind}),signal:controller.signal});
  if(!response.ok){const e=new Error(`MEDIA_PROVIDER_HTTP_${response.status}`) as Error&{retryAfterMs?:number};e.retryAfterMs=retryAfter(response);throw e;}
  const data=await readBoundedMediaJson(response,connector.maxBytes);
  if(typeof data.data!=='string'||!data.mimeType)throw new Error('MEDIA_PROVIDER_INVALID_RESPONSE');
  const bytes=Buffer.from(data.data,'base64');
  const mime=validateMediaPayload(connector.kind,data.mimeType,bytes,connector.maxBytes);
  return {bytes,mimeType:mime,metadata:data.metadata||{}};
 }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
}
export async function generateMediaArtifact(input:{kind:MediaKind;prompt:string;store:MediaStore;signal:AbortSignal}):Promise<MediaArtifact>{
 if(!input.prompt.trim()||input.prompt.length>12000)throw new Error('MEDIA_PROMPT_INVALID');
 const connectors=configuredMediaConnectors(input.kind);if(!connectors.length)throw new Error(`MEDIA_${input.kind.toUpperCase()}_CONNECTOR_NOT_CONFIGURED`);
 const errors:string[]=[];
 for(const connector of connectors){
  for(let attempt=1;attempt<=2;attempt++){
   try{
    const generated=await invoke(connector,input.prompt,input.signal);
    const metadata={...generated.metadata,...validateMediaMetadata(input.kind,generated.metadata)};
    const sha256=createHash('sha256').update(generated.bytes).digest('hex');
    const saved=await input.store.put({kind:input.kind,bytes:generated.bytes,mimeType:generated.mimeType,
      filename:`nexora-${input.kind}-${sha256.slice(0,16)}`,metadata});
    const url=new URL(saved.url);if(url.protocol!=='https:')throw new Error('MEDIA_STORAGE_URL_MUST_BE_HTTPS');
    return {provider:connector.id,model:connector.model,kind:input.kind,url:url.toString(),mimeType:generated.mimeType,
      sizeBytes:generated.bytes.length,sha256,metadata,createdAt:new Date().toISOString()};
   }catch(error){
    const e=error as Error&{retryAfterMs?:number};errors.push(`${connector.id}:${e.message}`);
    if(input.signal.aborted)throw new Error('MEDIA_GENERATION_CANCELLED');
    if(attempt===1&&(e.retryAfterMs||/HTTP_5\d\d|TIMEOUT|fetch failed/i.test(e.message)))await delay(Math.max(500,e.retryAfterMs||1000));
    else break;
   }
  }
 }
 throw new Error(`MEDIA_GENERATION_ALL_PROVIDERS_FAILED:${errors.join('|').slice(0,1800)}`);
}

export function createHttpMediaStore():MediaStore{
 const raw=process.env.NEXORA_STORAGE_UPLOAD_URL||'';
 const key=process.env.NEXORA_STORAGE_UPLOAD_API_KEY||'';
 if(!raw||!key)throw new Error('NEXORA_STORAGE_UPLOAD_URL_AND_API_KEY_REQUIRED');
 const endpoint=validateEndpoint(raw);
 return {async put(input){
  const response=await fetch(endpoint,{method:'POST',headers:{
   Authorization:`Bearer ${key}`,'Content-Type':input.mimeType,
   'X-Nexora-Media-Kind':input.kind,'X-Nexora-Filename':input.filename,
   'X-Nexora-Metadata':Buffer.from(JSON.stringify(input.metadata)).toString('base64url')
  },body:Buffer.from(input.bytes),signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw new Error(`MEDIA_STORAGE_HTTP_${response.status}`);
  const data=await response.json() as {url?:string;key?:string};
  if(typeof data.url!=='string')throw new Error('MEDIA_STORAGE_INVALID_RESPONSE');
  const url=new URL(data.url);if(url.protocol!=='https:')throw new Error('MEDIA_STORAGE_URL_MUST_BE_HTTPS');
  return {url:url.toString(),key:data.key};
 }};
}
