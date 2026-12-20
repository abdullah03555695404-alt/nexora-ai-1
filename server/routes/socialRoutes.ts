import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';
import {validateTenantId} from '../db/postgres/tenant.ts';
import {confirmSocialPost,queueSocialPost,scheduleApprovedSocialPost,type SocialPlatform} from '../social/socialPosting.ts';
import {createRateLimitGuard,createRateLimitMiddleware} from '../middleware/rateLimit.ts';

export const socialRoutes=Router();
const socialPostRateLimit=createRateLimitMiddleware(createRateLimitGuard({limit:12,windowMs:60_000}),req=>{
 const user=(req as AuthedRequest).auth?.user?.id||req.ip||'anonymous';
 const agent=(req.get('x-nexora-agent-id')||'interactive').slice(0,80);
 const platform=typeof req.body?.platform==='string'?req.body.platform:'unknown';
 return user+':'+agent+':'+platform;
});
const platforms=new Set<SocialPlatform>(['youtube','tiktok','instagram','facebook','x']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function htmlEscape(value:string){return value.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));}

socialRoutes.post('/social/posts',requireAuth,socialPostRateLimit,async(req:AuthedRequest,res:Response)=>{
  try{
    const body=req.body||{};
    if(!platforms.has(body.platform)||typeof body.idempotencyKey!=='string'||
       body.idempotencyKey.length<8||body.idempotencyKey.length>160||
       !body.content||typeof body.content!=='object'||Array.isArray(body.content)){
      res.status(400).json({error:'Invalid platform, idempotencyKey or content.'});return;
    }
    const pool=await getPostgresPool();
    const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
    const result=await queueSocialPost(pool,{
      tenantId,platform:body.platform,idempotencyKey:body.idempotencyKey,
      publicationId:typeof body.publicationId==='string'?body.publicationId:null,
      content:body.content
    });
    res.status(202).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'Unable to queue social post';
    res.status(message==='TENANT_MEMBERSHIP_REQUIRED'?403:503).json({error:message});
  }
});

// GET displays a confirmation form only; link scanners do not trigger publishing approval.
socialRoutes.get('/social/confirm/:tenantId/:postId',(req,res)=>{
  try{
    const tenantId=validateTenantId(req.params.tenantId);
    if(!UUID.test(req.params.postId)||typeof req.query.token!=='string')throw new Error('INVALID_CONFIRMATION_LINK');
    const token=String(req.query.token);
    if(!/^[A-Za-z0-9_-]{32,128}$/.test(token))throw new Error('INVALID_CONFIRMATION_TOKEN');
    const action=`/api/social/confirm/${tenantId}/${req.params.postId}`;
    res.type('html').send(`<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm social post</title><body><main><h1>Approve this social post?</h1><p>This approval allows NEXORA AI to attempt publishing to the selected platform.</p><form method="post" action="${htmlEscape(action)}"><input type="hidden" name="token" value="${htmlEscape(token)}"><button type="submit">Approve post</button></form></main></body></html>`);
  }catch{res.status(400).send('Invalid or expired confirmation link.');}
});

socialRoutes.post('/social/confirm/:tenantId/:postId',async(req,res)=>{
  try{
    const tenantId=validateTenantId(req.params.tenantId);
    if(!UUID.test(req.params.postId))throw new Error('INVALID_POST_ID');
    const token=typeof req.body?.token==='string'?req.body.token:'';
    if(!/^[A-Za-z0-9_-]{32,128}$/.test(token))throw new Error('INVALID_CONFIRMATION_TOKEN');
    const pool=await getPostgresPool();
    const result=await confirmSocialPost(pool,{tenantId,postId:req.params.postId,token});
    res.status(200).json({success:true,post:result});
  }catch(error){res.status(400).json({error:error instanceof Error?error.message:'Confirmation failed'});}
});

socialRoutes.post('/social/posts/:postId/schedule',requireAuth,socialPostRateLimit,async(req:AuthedRequest,res:Response)=>{
 try{
  if(!UUID.test(req.params.postId)||typeof req.body?.scheduledAt!=='string'){
   res.status(400).json({error:'postId and scheduledAt are required.'});return;
  }
  const pool=await getPostgresPool();
  const tenantId=await resolveTenantIdForOwner(pool,req.auth!.user!.id);
  const post=await scheduleApprovedSocialPost(pool,{tenantId,postId:req.params.postId,scheduledAt:req.body.scheduledAt});
  res.json({success:true,post});
 }catch(error){res.status(400).json({success:false,error:error instanceof Error?error.message:'Schedule failed'});}
});
