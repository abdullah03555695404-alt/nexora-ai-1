import {Router,type Response} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {getPostgresPool} from '../db/postgres/pool.ts';
import {resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';
import {withTenant} from '../db/postgres/tenant.ts';

export const companyDashboardRoutes=Router();
companyDashboardRoutes.use(requireAuth);
companyDashboardRoutes.get('/company/status',async(req:AuthedRequest,res:Response)=>{
 try{
  const pool=await getPostgresPool();const ownerId=req.auth!.user!.id;
  const tenantId=await resolveTenantIdForOwner(pool,ownerId);
  const data=await withTenant(pool,{tenantId},async client=>{
   const [tasks,media,social,workers]=await Promise.all([
    client.query(`SELECT state,count(*)::int AS count FROM tasks WHERE tenant_id=$1 GROUP BY state`,[tenantId]),
    client.query(`SELECT status,count(*)::int AS count FROM media_jobs WHERE tenant_id=$1 GROUP BY status`,[tenantId]),
    client.query(`SELECT status,count(*)::int AS count FROM social_posts WHERE tenant_id=$1 GROUP BY status`,[tenantId]),
    client.query(`SELECT count(*)::int AS active FROM worker_leases WHERE tenant_id=$1 AND state='running' AND lease_until>now()`,[tenantId])
   ]);
   return {tasks:tasks.rows,media:media.rows,social:social.rows,activeWorkers:workers.rows[0]?.active||0};
  });
  res.json({status:'ok',checkedAt:new Date().toISOString(),...data});
 }catch(error){res.status(503).json({status:'degraded',error:error instanceof Error?error.message:'Dashboard unavailable'});}
});
