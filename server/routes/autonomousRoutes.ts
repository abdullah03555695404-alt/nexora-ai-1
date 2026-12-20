import {Router} from 'express';
import type {Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {orchestrateCompanyGoal} from '../agents/companyOrchestrator.ts';
import {normalizeQueueStatus} from '../agents/queueStatus.ts';
import {mapTaskApiError,parseTaskSubmission} from '../agents/taskApiContract.ts';
import {createRateLimitGuard,createRateLimitMiddleware} from '../middleware/rateLimit.ts';

export const autonomousRoutes=Router();
autonomousRoutes.use(requireAuth);
const taskSubmissionRateLimit=createRateLimitMiddleware(createRateLimitGuard({limit:8,windowMs:60_000}),req=>{
 const user=(req as AuthedRequest).auth?.user?.id||req.ip||'anonymous';
 const agent=(req.get('x-nexora-agent-id')||'interactive').slice(0,80);
 return user+':'+agent+':task-submit';
});

autonomousRoutes.post('/autonomous/breakdown',taskSubmissionRateLimit,async(req:AuthedRequest,res:Response)=>{
  try{
    const submission=parseTaskSubmission({...((req.body&&typeof req.body==='object')?req.body:{}),idempotencyKey:(req.body as Record<string,unknown>|undefined)?.idempotencyKey??req.get('Idempotency-Key')});
    const pool=await getPostgresPool();
    const ownerId=req.auth!.user!.id;
    const tenantId=await resolveTenantIdForOwner(pool,ownerId);
    const result=await orchestrateCompanyGoal(pool,{tenantId,ownerId,goal:submission.goal,idempotencyKey:submission.idempotencyKey});
    res.status(result.created?202:200).json({success:true,...result,
      execution:'Durable PostgreSQL queue. A separately running worker is required to execute tasks.'});
  }catch(error){
    const mapped=mapTaskApiError(error);
    const requestId=String(res.getHeader('X-Request-ID')||'unknown');
    process.stderr.write(JSON.stringify({level:'error',event:'autonomous_breakdown_failed',requestId,code:mapped.code})+'\\n');
    res.status(mapped.status).json({success:false,error:mapped.code,requestId});
  }
});

autonomousRoutes.get('/autonomous/runs/:id',async(req:AuthedRequest,res:Response)=>{
  try{
    const pool=await getPostgresPool();
    const ownerId=req.auth!.user!.id;
    const tenantId=await resolveTenantIdForOwner(pool,ownerId);
    const run=await withTenant(pool,{tenantId},async client=>{
      const r=await client.query(
        'SELECT id,goal,status,plan,summary,created_at,updated_at FROM company_runs WHERE tenant_id=$1 AND owner_id=$2 AND id=$3',
        [tenantId,ownerId,req.params.id]
      );
      if(!r.rows[0])return null;
      const agents=await client.query(
        'SELECT id,task_id,agent_key,status,input,output,provider,model,attempt,error,started_at,finished_at FROM company_agent_runs WHERE tenant_id=$1 AND company_run_id=$2 ORDER BY created_at',
        [tenantId,req.params.id]
      );
      return {run:r.rows[0],agents:agents.rows.map(agent=>({...agent,status:normalizeQueueStatus(agent.status)}))};
    });
    if(!run){res.status(404).json({error:'Company run not found.'});return;}
    res.json(run);
  }catch(error){
    const requestId=String(res.getHeader('X-Request-ID')||'unknown');
    const errorName=error instanceof Error?error.name:'unknown_error';
    process.stderr.write(JSON.stringify({level:'error',event:'autonomous_run_lookup_failed',requestId,errorName})+'\\n');
    res.status(503).json({error:'TASK_SERVICE_UNAVAILABLE',requestId});
  }
});

// Client-supplied task objects are not execution authority. Tasks must be queued and leased by a worker.
autonomousRoutes.post('/autonomous/execute-task',(_req,res)=>{
  res.status(410).json({
    success:false,
    error:'Direct client-side task execution is disabled. Submit a company goal to /api/autonomous/breakdown; the persistent worker executes queued tasks.'
  });
});
