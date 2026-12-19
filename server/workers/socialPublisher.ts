import {getPostgresPool} from '../db/postgres/pool.ts';
import {notifyOpsAlert} from '../monitoring/alerts.ts';
import {listTenantIdsForWorker} from '../db/postgres/tenantIdentity.ts';
import {publishOneSocialPost} from '../social/socialPosting.ts';
import {createSocialGatewayAdapters} from '../social/socialGatewayAdapter.ts';
import {createFacebookPageAdapter} from '../social/facebookGraphAdapter.ts';
import {blockedSocialAdapters} from '../social/socialPosting.ts';
export async function startSocialPublisher(signal:AbortSignal,workerId='nexora-social-publisher'){
 const pollMs=Math.max(2000,Math.min(60000,Number(process.env.NEXORA_SOCIAL_POLL_MS)||10000));
 while(!signal.aborted){
  try{
   const pool=await getPostgresPool();
   const gatewayReady=Boolean(process.env.NEXORA_SOCIAL_GATEWAY_URL?.trim()&&process.env.NEXORA_SOCIAL_GATEWAY_API_KEY?.trim());
   const adapters=gatewayReady?createSocialGatewayAdapters():{...blockedSocialAdapters(),facebook:createFacebookPageAdapter()};
   const tenants=await listTenantIdsForWorker(pool);let didWork=false;
   for(const tenantId of tenants){if(signal.aborted)break;const result=await publishOneSocialPost(pool,tenantId,adapters);if(result.status!=='idle')didWork=true;}
   if(!didWork)await new Promise<void>(resolve=>{const timer=setTimeout(resolve,pollMs);signal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});});
  }catch(error){
   const errorType=error instanceof Error?error.name:'unknown_error';
   process.stderr.write(`[${workerId}] social publisher error: ${errorType.slice(0,80)}\\n`);
   void notifyOpsAlert('social_publisher_error',error instanceof Error?error.name:'unknown_error');
   await new Promise<void>(resolve=>{const timer=setTimeout(resolve,Math.min(30000,pollMs*2));signal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});});
  }
 }
}
