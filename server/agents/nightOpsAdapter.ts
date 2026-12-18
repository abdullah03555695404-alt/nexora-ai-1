import type {PgPool,PgClient} from '../agents/postgresQueue.ts';
import {recoverExpiredLeases} from '../agents/postgresQueue.ts';
import type {ToolCatalog,ToolRecruitPolicy} from './toolRecruiter.ts';
import {recruitTools} from './toolRecruiter.ts';
import {recoverTenantLeases} from './tenantQueue.ts';
import {recruitSeniorAgents,type SeniorCatalog,type SeniorRecruitPolicy} from '../agents/seniorAgentRecruiter.ts';
import type {NightOps,NightJob} from '../agents/nightlyScheduler.ts';

export interface NightOpsServices {
  pool:PgPool;
  seniorCatalog:SeniorCatalog;
  seniorPolicy?:SeniorRecruitPolicy;
  tenantId?:string;
  toolCatalog?:ToolCatalog;
  toolPolicy?:ToolRecruitPolicy;
  discoverTools?:()=>Promise<unknown>;
  runProductionWork:()=>Promise<unknown>;
  hrReview:()=>Promise<unknown>;
  prepareReports:()=>Promise<unknown>;
  finalizeReports:()=>Promise<unknown>;
}
export function createNightOps(services:NightOpsServices):NightOps {
  const held=new Map<NightJob,PgClient>();
  const lockKey=(job:NightJob)=>`nexora:night-job:${job}`;
  return {
    async acquireLock(job){
      if(held.has(job))return false;
      const client=await services.pool.connect();
      try{
        const r=await client.query<{acquired:boolean}>('SELECT pg_try_advisory_lock(hashtext($1)) AS acquired',[lockKey(job)]);
        if(!r.rows[0]?.acquired){client.release();return false;}
        held.set(job,client);
        return true;
      }catch(error){client.release();throw error;}
    },
    async releaseLock(job){
      const client=held.get(job);if(!client)return;
      try{await client.query('SELECT pg_advisory_unlock(hashtext($1))',[lockKey(job)]);}
      finally{held.delete(job);client.release();}
    },
    async queueSweep(){
      const tenants=await services.pool.query<{tenant_id:string}>('SELECT DISTINCT tenant_id FROM tenant_memberships ORDER BY tenant_id');
      const results=[];
      for(const tenant of tenants.rows)results.push(await recoverTenantLeases(services.pool,tenant.tenant_id,500));
      return {tenants:tenants.rows.length,recovered:results.reduce((n,x)=>n+x.recovered,0),deadLettered:results.reduce((n,x)=>n+x.deadLettered,0)};
    },
    async healthCheck(){
      const r=await services.pool.query<{version:string;now:string}>('SELECT current_setting(\'server_version\') AS version,now()::text AS now');
      return {database:'reachable',postgresVersion:r.rows[0]?.version??'unknown',checkedAt:r.rows[0]?.now??new Date().toISOString()};
    },
    async discoverSeniorAgents(){
      if(!services.tenantId)return {status:'BLOCKED',reason:'Tenant identity is required before tenant-scoped senior recruitment.'};
      return {status:'BLOCKED',reason:'Senior recruiter writes are not yet migrated to tenant-scoped transactions; no candidate was created.'};
    },
    async discoverTools(){
      if(!services.tenantId||!services.toolCatalog)return {status:'BLOCKED',reason:'Tenant ID and configured ToolCatalog are required.'};
      return recruitTools(services.pool,services.tenantId,services.toolCatalog,services.toolPolicy);
    },
    async runProductionWork(){return services.runProductionWork();},
    async retrySweep(){
      const tenants=await services.pool.query<{tenant_id:string}>('SELECT DISTINCT tenant_id FROM tenant_memberships ORDER BY tenant_id');
      const results=[];
      for(const tenant of tenants.rows)results.push(await recoverTenantLeases(services.pool,tenant.tenant_id,500));
      return {tenants:tenants.rows.length,recovered:results.reduce((n,x)=>n+x.recovered,0),deadLettered:results.reduce((n,x)=>n+x.deadLettered,0)};
    },
    async hrReview(){return services.hrReview();},
    async prepareReports(){return services.prepareReports();},
    async finalizeReports(){return services.finalizeReports();}
  };
}
