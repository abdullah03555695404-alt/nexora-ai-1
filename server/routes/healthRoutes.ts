import { notifyOpsAlert } from '../monitoring/alerts.ts';
import { Router } from 'express';
import { getPostgresPool } from '../db/postgres/pool.ts';
import {buildReadinessSnapshot} from '../monitoring/readiness.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {listTenantIdsForWorker} from '../db/postgres/tenantIdentity.ts';

export const healthRoutes = Router();

healthRoutes.get('/health/live', (_req, res) => {
  res.status(200).json({ status: 'alive', service: 'nexora-ai', checkedAt: new Date().toISOString() });
});

healthRoutes.get('/health', async (_req, res) => {
  const checkedAt = new Date().toISOString();

  try {
    const pool = await getPostgresPool();
    const result = await pool.query<{
      version: string;
      database_time: string;
    }>(
      `SELECT current_setting('server_version') AS version,
              now()::text AS database_time`
    );

    res.status(200).json({
      status: 'ok',
      service: 'nexora-ai',
      database: 'connected',
      postgresVersion: result.rows[0]?.version ?? 'unknown',
      databaseTime: result.rows[0]?.database_time ?? null,
      checkedAt
    });
  } catch (error) {
    void notifyOpsAlert('database_health_degraded', error instanceof Error ? error.name : 'unknown database error');
    res.status(503).json({
      status: 'degraded',
      service: 'nexora-ai',
      database: 'unavailable',
      checkedAt
    });
  }
});

healthRoutes.get('/ready', async (_req, res) => {
  const adapters:string[]=[];
  for(const [name,key] of [
    ['gemini','GEMINI_API_KEY'],['groq','GROQ_API_KEY'],
    ['openrouter','OPENROUTER_API_KEY'],['openai','OPENAI_API_KEY'],
    ['anthropic','ANTHROPIC_API_KEY'],['ollama','OLLAMA_BASE_URL']
  ] as const)if((process.env[key]||'').trim())adapters.push(name);
  if(process.env.FB_APP_ID&&process.env.FB_APP_SECRET&&process.env.FB_PAGE_ID&&process.env.PUBLIC_BASE_URL&&process.env.FB_TOKEN_ENCRYPTION_KEY)adapters.push('facebook-oauth-configured');
  if(process.env.NEXORA_SOCIAL_GATEWAY_URL&&process.env.NEXORA_SOCIAL_GATEWAY_API_KEY)adapters.push('social-gateway-configured');
  const workerEnabled=process.env.NEXORA_WORKER_ENABLED==='true';
  try{
    const pool=await getPostgresPool();
    const tenantIds=await listTenantIdsForWorker(pool);
    let queueDepth=0,runningTasks=0;
    const activeWorkerIds=new Set<string>();
    for(const tenantId of tenantIds){
      const [queueResult,workerResult]=await Promise.all([
        withTenant(pool,{tenantId},client=>
          client.query<{queued:string|number;running:string|number}>(
            `SELECT COUNT(*) FILTER (WHERE state IN ('queued','retry_wait'))::int AS queued,
                    COUNT(*) FILTER (WHERE state='running')::int AS running
             FROM tasks WHERE tenant_id=$1`,[tenantId]
          )
        ),
        withTenant(pool,{tenantId},client=>
          client.query<{worker_id:string}>(
            `SELECT worker_id FROM worker_leases
             WHERE tenant_id=$1 AND state='running'
               AND lease_until>now()
               AND heartbeat_at>now()-interval '2 minutes'`,[tenantId]
          )
        )
      ]);
      queueDepth+=Number(queueResult.rows[0]?.queued||0);
      runningTasks+=Number(queueResult.rows[0]?.running||0);
      for(const worker of workerResult.rows)activeWorkerIds.add(worker.worker_id);
    }
    const activeWorkers=activeWorkerIds.size;
    const snapshot=buildReadinessSnapshot({
      databaseReady:true,workerEnabled,workerHeartbeatHealthy:activeWorkers>0,
      activeWorkers,queueDepth,runningTasks,adapters
    });
    res.status(snapshot.status==='ready'?200:503).json(snapshot);
  }catch(error){
    void notifyOpsAlert('readiness_check_failed',error instanceof Error?error.name:'unknown readiness error');
    const snapshot=buildReadinessSnapshot({
      databaseReady:false,workerEnabled,workerHeartbeatHealthy:false,activeWorkers:0,queueDepth:0,runningTasks:0,adapters
    });
    res.status(503).json(snapshot);
  }
});
