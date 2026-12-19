import type {SocialAdapters,SocialPlatformAdapter,PublishInput,PublishReceipt} from '../social/socialPosting.ts';
function gatewayConfig(){
 const raw=process.env.NEXORA_SOCIAL_GATEWAY_URL||'',key=process.env.NEXORA_SOCIAL_GATEWAY_API_KEY||'';
 if(!raw||!key)throw new Error('NEXORA_SOCIAL_GATEWAY_NOT_CONFIGURED');
 const url=new URL(raw);
 if(url.protocol!=='https:'||url.username||url.password||url.hostname==='localhost'||url.hostname.endsWith('.local')||url.hostname.endsWith('.internal'))throw new Error('SOCIAL_GATEWAY_URL_MUST_BE_PUBLIC_HTTPS');
 return {base:url.origin,key};
}
async function call(path:string,method:'GET'|'POST',key:string,body?:unknown){
 const config=gatewayConfig();
 const response=await fetch(new URL(path,config.base),{method,headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 if(!response.ok){const retry=Number(response.headers.get('retry-after')||0);const error=new Error(`SOCIAL_GATEWAY_HTTP_${response.status}`) as Error&{retryAfterMs?:number};error.retryAfterMs=Math.min(1800000,Math.max(0,retry*1000));throw error;}
 return response.json() as Promise<Record<string,unknown>>;
}
export function createSocialGatewayAdapters():SocialAdapters{
 const {key}=gatewayConfig();
 const adapter:SocialPlatformAdapter={
  async publish(input:PublishInput):Promise<PublishReceipt>{
   const data=await call('/v1/publish','POST',key,{idempotencyKey:`nexora-social-${input.id}`,platform:input.platform,content:input.content});
   if(typeof data.externalPostId!=='string'||typeof data.url!=='string')throw new Error('SOCIAL_GATEWAY_INVALID_PUBLISH_RECEIPT');
   return {externalPostId:data.externalPostId,url:data.url};
  },
  async verify(url:string){const data=await call('/v1/verify','POST',key,{url});return data.verified===true;}
 };
 return {youtube:adapter,tiktok:adapter,instagram:adapter,facebook:adapter,x:adapter};
}
