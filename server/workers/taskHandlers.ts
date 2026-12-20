import {streamProviderReply} from '../ai/providerRegistry.ts';
import type {TaskHandlers} from './queueWorker.ts';
import {
  providerCircuitAllows,recordProviderOutcome,reserveTenantBudget,
  releaseTenantBudget,settleTenantBudget
} from '../agents/tenantQueue.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {recordTenantProviderMetric,newTraceId,withNexoraSpan} from '../observability/telemetry.ts';
import {generateMediaArtifact,createHttpMediaStore,type MediaKind} from '../media/mediaConnectors.ts';
import {queueSocialPost,type SocialPlatform} from '../social/socialPosting.ts';

const SYSTEM:Record<string,string>={
  research:'Research the requested topic. Separate verified facts, uncertainty and sources. Never invent citations.',
  code:'Produce secure maintainable code. Include tests and explain assumptions. Never claim code was executed.',
  website:'Create a responsive accessible website implementation plan and source artifacts. Do not claim deployment.',
  app:'Create an application implementation plan and source artifacts. Do not claim deployment.',
  image:'Create a detailed original image brief. Do not claim an image was rendered.',
  writing:'Write the requested content with accurate claims and clear structure.'
};

export function createTaskHandlers():TaskHandlers{
  const textHandler=async(task:any,context:any)=>{
    if(!context.tenantId)throw new Error('TENANT_CONTEXT_REQUIRED');
    if(context.signal.aborted)throw new Error('WORKER_ABORTED');
    if(process.env.NEXORA_GEMINI_FREE_TIER_CONFIRMED!=='true')
      throw new Error('GEMINI_FREE_TIER_NOT_CONFIRMED; provider execution is disabled to prevent unapproved charges.');
    const pool=await getPostgresPool();
    const provider='gemini';
    if(!(await providerCircuitAllows(pool,context.tenantId,provider)))
      throw new Error('PROVIDER_CIRCUIT_OPEN');
    const estimatedInput=Math.ceil((task.prompt||'').length/4);
    const reservationKey=`task:${task.id}:gemini`;
    await reserveTenantBudget(pool,{
      tenantId:context.tenantId,taskId:task.id,idempotencyKey:reservationKey,
      estimatedCostMicros:0,estimatedTokens:estimatedInput+4096
    });
    const started=Date.now();
    try{
      const traceId=newTraceId();
      const reply=await withNexoraSpan('nexora.provider.generate',{
        'tenant.id':context.tenantId,'task.id':task.id,'provider.name':provider
      },async span=>{
        const result=await streamProviderReply({
          provider:'gemini',allowFailover:false,
          systemInstruction:SYSTEM[task.kind]||'Complete the task accurately and safely.',
          turns:[{role:'user',text:task.prompt}],
          onChunk:()=>{},
          signal:context.signal
        });
        span.setAttribute('provider.model',result.model);
        return result;
      });
      if(context.signal.aborted)throw new Error('WORKER_ABORTED');
      const outputTokens=Math.ceil(reply.fullText.length/4);
      await settleTenantBudget(pool,{
        tenantId:context.tenantId,provider:reply.provider,model:reply.model,
        idempotencyKey:reservationKey,tokensIn:estimatedInput,tokensOut:outputTokens,
        costMicros:0,taskId:task.id
      });
      await recordProviderOutcome(pool,context.tenantId,provider,true);
      await recordTenantProviderMetric(pool,{
        tenantId:context.tenantId,provider:reply.provider,model:reply.model,
        capability:task.kind,department:task.department,latencyMs:Date.now()-started,
        tokensIn:estimatedInput,tokensOut:outputTokens,costMicros:0,outcome:'success',traceId
      });
      return {provider:reply.provider,model:reply.model,output:reply.fullText,estimatedTokens:estimatedInput+outputTokens};
    }catch(error){
      await releaseTenantBudget(pool,context.tenantId,reservationKey).catch(()=>undefined);
      await recordProviderOutcome(pool,context.tenantId,provider,false,error instanceof Error?error.message:String(error)).catch(()=>undefined);
      await recordTenantProviderMetric(pool,{
        tenantId:context.tenantId,provider,model:'unknown',capability:task.kind,
        department:task.department,latencyMs:Date.now()-started,tokensIn:0,tokensOut:0,
        costMicros:0,outcome:error instanceof Error&&error.message==='TASK_TIMEOUT'?'timeout':'error'
      }).catch(()=>undefined);
      throw error;
    }
  };
  const mediaHandler=(kind:MediaKind)=>async(task:any,context:any)=>{
    if(!context.tenantId)throw new Error('TENANT_CONTEXT_REQUIRED');
    if(process.env.NEXORA_MEDIA_FREE_TIER_CONFIRMED!=='true')
      throw new Error('MEDIA_FREE_TIER_NOT_CONFIRMED; provider execution is disabled to prevent unapproved charges.');
    const artifact=await generateMediaArtifact({
      kind,prompt:String(task.prompt||''),store:createHttpMediaStore(),signal:context.signal
    });
    return {provider:artifact.provider,model:artifact.model,artifact};
  };
  return {
    research:textHandler,code:textHandler,website:textHandler,app:textHandler,
    writing:textHandler,qa:textHandler,
    image:mediaHandler('image'),
    audio:mediaHandler('audio'),
    video:mediaHandler('video'),
    publish:async(task:any,context:any)=>{
      if(!context.tenantId)throw new Error('TENANT_CONTEXT_REQUIRED');
      const platform=(process.env.NEXORA_DEFAULT_SOCIAL_PLATFORM||'').trim() as SocialPlatform;
      if(!['youtube','tiktok','instagram','facebook','x'].includes(platform))
        throw new Error('NEXORA_DEFAULT_SOCIAL_PLATFORM_MUST_BE_CONFIGURED');
      const pool=await getPostgresPool();
      const draft=await queueSocialPost(pool,{
        tenantId:context.tenantId,platform,idempotencyKey:`task-${task.id}`,
        content:{text:String(task.prompt||''),title:String(task.title||'NEXORA AI draft')}
      });
      return {status:draft.status,postId:draft.id,confirmationUrl:draft.confirmationUrl,
        note:'Draft created. Human approval and scheduling are required before publishing.'};
    }
  };
}
