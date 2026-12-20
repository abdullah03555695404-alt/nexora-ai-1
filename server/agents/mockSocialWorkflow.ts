import {runAgentLifecycle,type AgentLifecycleStatus} from './agentLifecycle.ts';
import type {PgPool} from './postgresQueue.ts';
import {encryptOAuthToken,decryptOAuthToken} from '../social/oauthSecurity.ts';
import {queueSocialPost,confirmSocialPost,scheduleApprovedSocialPost,type SocialPlatform} from '../social/socialPosting.ts';

export interface MockSocialWorkflowInput {
  pool:PgPool;taskId:string;tenantId:string;oauthToken:string;encryptionKey:Buffer;
  platform:SocialPlatform;content:Record<string,unknown>;scheduledAt:string;
}
export interface MockSocialWorkflowResult {
  status:'succeeded'|'failed'|'cancelled';
  events:string[];
  output?:{postId:string;platform:SocialPlatform;status:string;scheduledAt:string};
  error?:string;
}
export async function runMockSocialWorkflow(input:MockSocialWorkflowInput):Promise<MockSocialWorkflowResult>{
  const events=['task:created'];
  let output:MockSocialWorkflowResult['output'];
  const lifecycle=await runAgentLifecycle({
    taskId:input.taskId,
    onStatus:(status:AgentLifecycleStatus)=>events.push('agent:'+status),
    run:async()=>{
      events.push('task:picked_up');
      const envelope=encryptOAuthToken(input.oauthToken,input.encryptionKey);
      if(decryptOAuthToken(envelope,input.encryptionKey)!==input.oauthToken)
        throw new Error('MOCK_OAUTH_TOKEN_VERIFICATION_FAILED');
      events.push('oauth:verified');
      const draft=await queueSocialPost(input.pool,{
        tenantId:input.tenantId,platform:input.platform,
        idempotencyKey:'e2e-'+input.taskId,content:input.content
      });
      if(!draft.created||!draft.confirmationUrl)throw new Error('MOCK_SOCIAL_DRAFT_NOT_CONFIRMABLE');
      const confirmation=new URL(draft.confirmationUrl);
      const token=confirmation.searchParams.get('token');
      if(!token)throw new Error('MOCK_SOCIAL_CONFIRMATION_TOKEN_MISSING');
      await confirmSocialPost(input.pool,{tenantId:input.tenantId,postId:draft.id,token});
      const scheduled=await scheduleApprovedSocialPost(input.pool,{
        tenantId:input.tenantId,postId:draft.id,scheduledAt:input.scheduledAt
      });
      events.push('social:scheduled');
      output={postId:draft.id,platform:input.platform,status:String(scheduled.status),scheduledAt:new Date(input.scheduledAt).toISOString()};
      events.push('task:status_updated');
      return output;
    }
  });
  if(lifecycle.status==='succeeded')return {status:'succeeded',events,output:lifecycle.output};
  if(lifecycle.status==='cancelled')return {status:'cancelled',events};
  return {status:'failed',events,error:lifecycle.error||'MOCK_SOCIAL_WORKFLOW_FAILED'};
}
