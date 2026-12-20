import {createHash} from 'node:crypto';
import {validatePublishReceipt,type PublishingPlatform,type PublishingReceipt} from './socialPublishing.ts';

export interface SocialPublishInput {id:string;platform:PublishingPlatform;content:Record<string,unknown>;}
export interface SocialAdapter {publish(input:SocialPublishInput):Promise<PublishingReceipt>;verify(url:string):Promise<boolean>;}
export interface PublishRetryOptions {maxAttempts?:number;baseDelayMs?:number;maxDelayMs?:number;signal?:AbortSignal;sleep?:(milliseconds:number,signal?:AbortSignal)=>Promise<void>;}
const HOSTS:Record<PublishingPlatform,string>={youtube:'www.youtube.com',tiktok:'www.tiktok.com',instagram:'www.instagram.com',facebook:'www.facebook.com',x:'x.com'};
const PLATFORMS=Object.keys(HOSTS) as PublishingPlatform[];
function abortIfNeeded(signal?:AbortSignal):void {if(signal?.aborted)throw new Error('SOCIAL_PUBLISH_ABORTED');}
function defaultSleep(milliseconds:number,signal?:AbortSignal):Promise<void>{return new Promise((resolve,reject)=>{abortIfNeeded(signal);const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve();},milliseconds);const onAbort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);reject(new Error('SOCIAL_PUBLISH_ABORTED'));};signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();});}

export function createMockSocialAdapters():Record<PublishingPlatform,SocialAdapter>{
  return Object.fromEntries(PLATFORMS.map(platform=>{
    const host=HOSTS[platform];
    const adapter:SocialAdapter={
      async publish(input){
        if(input.platform!==platform)throw new Error('SOCIAL_ADAPTER_PLATFORM_MISMATCH');
        if(!input.id||input.id.length>128||!input.content||typeof input.content!=='object'||Array.isArray(input.content))throw new Error('SOCIAL_PUBLISH_INPUT_INVALID');
        const digest=createHash('sha256').update(input.id).update(JSON.stringify(input.content)).digest('hex').slice(0,16);
        const path=platform==='youtube'?'watch?v='+digest:platform==='x'?'status/'+digest:'p/'+digest;
        return {externalPostId:'mock-'+digest,url:'https://'+host+'/'+path};
      },
      async verify(url){try{validatePublishReceipt(platform,{externalPostId:'mock-verification',url});return true;}catch{return false;}}
    };
    return [platform,adapter];
  })) as Record<PublishingPlatform,SocialAdapter>;
}

export async function publishWithRetry(adapter:SocialAdapter,input:SocialPublishInput,options:PublishRetryOptions={}):Promise<PublishingReceipt>{
  const maxAttempts=options.maxAttempts??3,baseDelayMs=options.baseDelayMs??500,maxDelayMs=options.maxDelayMs??30_000,sleep=options.sleep??defaultSleep;
  if(!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>10||!Number.isSafeInteger(baseDelayMs)||baseDelayMs<0||!Number.isSafeInteger(maxDelayMs)||maxDelayMs<baseDelayMs)throw new Error('SOCIAL_RETRY_OPTIONS_INVALID');
  if(!input||!input.id||input.id.length>128||!PLATFORMS.includes(input.platform)||!input.content||typeof input.content!=='object'||Array.isArray(input.content))throw new Error('SOCIAL_PUBLISH_INPUT_INVALID');
  let lastError:unknown;
  for(let attempt=1;attempt<=maxAttempts;attempt++){
    abortIfNeeded(options.signal);
    try{
      const receipt=await adapter.publish(input);
      abortIfNeeded(options.signal);
      validatePublishReceipt(input.platform,receipt);
      if(!(await adapter.verify(receipt.url)))throw new Error('PUBLISHED_URL_VERIFICATION_FAILED');
      abortIfNeeded(options.signal);
      return receipt;
    }catch(error){
      if(options.signal?.aborted)throw new Error('SOCIAL_PUBLISH_ABORTED');
      if(error instanceof Error&&error.message==='PUBLISHED_URL_VERIFICATION_FAILED')throw error;
      lastError=error;
      if(attempt===maxAttempts)break;
      const requested=Number((error as {retryAfterMs?:unknown})?.retryAfterMs);
      const exponential=Math.min(maxDelayMs,baseDelayMs*2**Math.min(attempt-1,20));
      const delay=Number.isFinite(requested)&&requested>=0?Math.min(maxDelayMs,Math.max(exponential,requested)):exponential;
      await sleep(delay,options.signal);
    }
  }
  throw lastError instanceof Error?lastError:new Error('SOCIAL_PUBLISH_FAILED');
}
