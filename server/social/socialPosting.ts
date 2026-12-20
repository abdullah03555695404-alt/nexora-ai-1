import {createHash,randomBytes} from 'node:crypto';
import type {PgPool} from '../agents/postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {socialStatusToQueueStatus} from '../agents/queueStatus.ts';
import {validatePublishReceipt,validateScheduleTime} from './socialPublishing.ts';
import {createAuditRecord,writeAuditRecord} from '../monitoring/auditLog.ts';
function auditSocial(event:string,entityId:string,details:Record<string,unknown>){try{writeAuditRecord(createAuditRecord({event,actorType:'worker',entityType:'social_post',entityId,details}));}catch{}}

export type SocialPlatform='youtube'|'tiktok'|'instagram'|'facebook'|'x';
export interface PublishInput {id:string;platform:SocialPlatform;content:Record<string,unknown>;}
export interface PublishReceipt {externalPostId:string;url:string;}
export interface SocialPlatformAdapter {
  publish(input:PublishInput):Promise<PublishReceipt>;
  verify(url:string):Promise<boolean>;
}
export type SocialAdapters=Partial<Record<SocialPlatform,SocialPlatformAdapter>>;
const PLATFORMS=new Set<SocialPlatform>(['youtube','tiktok','instagram','facebook','x']);
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
export function reviewSocialContent(platform:SocialPlatform,content:Record<string,unknown>){
 const body=String(content.text||content.caption||'').trim();
 const reasons:string[]=[];
 const maxChars:Record<SocialPlatform,number>={youtube:5000,tiktok:2200,instagram:2200,facebook:63206,x:280};
 if(!body)reasons.push('POST_TEXT_REQUIRED');
 if(body.length>maxChars[platform])reasons.push('PLATFORM_TEXT_LIMIT_EXCEEDED');
 if(Object.keys(content).length>30||JSON.stringify(content).length>200000)reasons.push('POST_PAYLOAD_TOO_LARGE');
 if(/(?:buy|sell|download)\s+(?:stolen|counterfeit|weapon|explosive)|\bguaranteed\s+(?:cure|profit|returns)\b/i.test(body))reasons.push('PROHIBITED_OR_MISLEADING_CLAIM_REQUIRES_REVIEW');
 return {status:reasons.length?'blocked' as const:'passed' as const,reasons};
}
const retryDelay=(attempt:number)=>Math.min(6*60*60_000,1000*30*2**Math.max(0,attempt-1));

function confirmationBase(){
  const raw=(process.env.NEXORA_PUBLIC_URL||'').trim();
  if(!raw)throw new Error('NEXORA_PUBLIC_URL_REQUIRED_FOR_MANUAL_CONFIRMATION');
  const url=new URL(raw);
  if(url.protocol!=='https:')throw new Error('NEXORA_PUBLIC_URL_MUST_USE_HTTPS');
  return url.origin;
}

export async function queueSocialPost(pool:PgPool,input:{
  tenantId:string;publicationId?:string|null;platform:SocialPlatform;
  idempotencyKey:string;content:Record<string,unknown>;
}){
  if(!PLATFORMS.has(input.platform))throw new Error('UNSUPPORTED_SOCIAL_PLATFORM');
  const base=confirmationBase();
  const review=reviewSocialContent(input.platform,input.content);
  const token=randomBytes(32).toString('base64url');
  const result=await withTenant(pool,{tenantId:input.tenantId},async client=>{
    const inserted=await client.query<{id:string;status:string}>(
      `INSERT INTO social_posts(tenant_id,publication_id,platform,idempotency_key,content,status,confirmation_token_hash,policy_status,policy_reasons)
       VALUES($1,$2,$3,$4,$5::jsonb,CASE WHEN $7='passed' THEN 'pending' ELSE 'blocked' END,$6,$7,$8::jsonb)
       ON CONFLICT(tenant_id,idempotency_key) DO NOTHING
       RETURNING id,status`,
      [input.tenantId,input.publicationId||null,input.platform,input.idempotencyKey,JSON.stringify(input.content),hash(token),review.status,JSON.stringify(review.reasons)]
    );
    if(inserted.rowCount===0){
      const existing=await client.query<{id:string;status:string}>(
        'SELECT id,status FROM social_posts WHERE tenant_id=$1 AND idempotency_key=$2',
        [input.tenantId,input.idempotencyKey]
      );
      return {id:existing.rows[0].id,status:existing.rows[0].status,created:false};
    }
    return {id:inserted.rows[0].id,status:inserted.rows[0].status,created:true};
  });
  if(result.created)auditSocial('social.post_queued',result.id,{platform:input.platform,status:result.status});
  return {
    ...result,
    confirmationUrl:result.created&&review.status==='passed'?`${base}/api/social/confirm/${input.tenantId}/${result.id}?token=${token}`:null
  };
}

export async function confirmSocialPost(pool:PgPool,input:{
  tenantId:string;postId:string;token:string;
}){
  const digest=hash(input.token);
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const r=await client.query(
      `UPDATE social_posts SET status='queued',confirmation_token_hash=NULL,reviewed_at=now(),updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status='pending' AND policy_status='passed' AND confirmation_token_hash=$3
       RETURNING id,platform,status`,
      [input.tenantId,input.postId,digest]
    );
    if(r.rowCount!==1)throw new Error('INVALID_OR_EXPIRED_CONFIRMATION');
    auditSocial('social.post_approved',input.postId,{tenantScoped:true});
    return r.rows[0];
  });
}


export async function scheduleApprovedSocialPost(pool:PgPool,input:{tenantId:string;postId:string;scheduledAt:string}){
 const when=validateScheduleTime(input.scheduledAt);
 return withTenant(pool,{tenantId:input.tenantId},async client=>{
  const r=await client.query(`UPDATE social_posts SET status='approved',scheduled_at=$1,available_at=$1,updated_at=now()
   WHERE tenant_id=$2 AND id=$3 AND status='queued' AND policy_status='passed'
   RETURNING id,platform,status,scheduled_at`,[when,input.tenantId,input.postId]);
  if(r.rowCount!==1)throw new Error('POST_MUST_BE_POLICY_CLEARED_AND_APPROVED_BEFORE_SCHEDULING');
  auditSocial('social.post_scheduled',input.postId,{scheduledAt:when});
  return r.rows[0];
 });
}

export async function publishOneSocialPost(
  pool:PgPool,tenantId:string,adapters:SocialAdapters
){
  const post=await withTenant(pool,{tenantId},async client=>{
    const r=await client.query<{id:string;platform:SocialPlatform;content:Record<string,unknown>;attempts:number}>(
      `SELECT id,platform,content,attempts FROM social_posts
       WHERE tenant_id=$1 AND status='approved' AND policy_status='passed' AND available_at<=now()
       ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [tenantId]
    );
    const row=r.rows[0];
    if(!row)return null;
    const u=await client.query(
      "UPDATE social_posts SET status='publishing',attempts=attempts+1,updated_at=now() WHERE tenant_id=$1 AND id=$2 AND status='approved'",
      [tenantId,row.id]
    );
    return u.rowCount===1?{...row,attempts:Number(row.attempts)+1}:null;
  });
  if(!post)return {status:'idle' as const};
  const adapter=adapters[post.platform as SocialPlatform];
  auditSocial('social.publish_attempt',post.id,{platform:post.platform,attempt:post.attempts});
  try{
    if(!adapter)throw new Error(`PLATFORM_CREDENTIALS_OR_ADAPTER_REQUIRED:${post.platform}`);
    const receipt=await adapter.publish({
      id:post.id,platform:post.platform as SocialPlatform,content:post.content
    });
    validatePublishReceipt(post.platform,receipt);
    if(!(await adapter.verify(receipt.url)))throw new Error('PUBLISHED_URL_VERIFICATION_FAILED');
    await withTenant(pool,{tenantId},async client=>{
      const r=await client.query(
        "UPDATE social_posts SET status='published',external_post_id=$1,published_url=$2,last_error=NULL,updated_at=now() WHERE tenant_id=$3 AND id=$4 AND status='publishing'",
        [receipt.externalPostId,receipt.url,tenantId,post.id]
      );
      if(r.rowCount!==1)throw new Error('SOCIAL_POST_STATE_CHANGED');
    });
    auditSocial('social.publish_succeeded',post.id,{platform:post.platform});
    return {status:'published' as const,queueStatus:socialStatusToQueueStatus('published'),id:post.id,url:receipt.url};
  }catch(error){
    const message=(error instanceof Error?error.message:String(error)).slice(0,1000);
    const retryAfter=Number((error as {retryAfterMs?:number})?.retryAfterMs)||0;
    const terminal=post.attempts>=5;
    await withTenant(pool,{tenantId},async client=>{
      await client.query(
        "UPDATE social_posts SET status=$1,available_at=CASE WHEN $1='approved' THEN now()+($2*interval '1 millisecond') ELSE now() END,last_error=$3,updated_at=now() WHERE tenant_id=$4 AND id=$5 AND status='publishing'",
        [terminal?'failed':'approved',Math.max(retryDelay(post.attempts),Math.min(1800000,Math.max(0,retryAfter))),message,tenantId,post.id]
      );
    });
    auditSocial('social.publish_failed',post.id,{platform:post.platform,attempt:post.attempts,terminal});
    return {status:terminal?'failed' as const:'retry_scheduled' as const,queueStatus:socialStatusToQueueStatus('failed',{attempts:post.attempts,maxAttempts:5}),id:post.id,error:message};
  }
}

/** Safe default: no provider is called until an explicit OAuth/API adapter is installed. */
export function blockedSocialAdapters():SocialAdapters{
  const blocked=async()=>{throw new Error('PLATFORM_OAUTH_OR_API_CREDENTIALS_NOT_CONFIGURED');};
  return Object.fromEntries([...PLATFORMS].map(platform=>[platform,{
    publish:blocked,
    verify:async()=>false
  }])) as SocialAdapters;
}
