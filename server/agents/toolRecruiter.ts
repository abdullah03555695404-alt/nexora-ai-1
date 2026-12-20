import type {PgPool} from './postgresQueue.ts';
import type {ToolCandidate} from './contracts.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {isCandidateWithinFreeTierPolicy} from './recruitmentPolicy.ts';

export interface ToolCatalog {
  discover(limit:number):Promise<ToolCandidate[]>;
  verify(candidate:ToolCandidate):Promise<{verified:boolean;reason?:string}>;
  sandboxTest(candidate:ToolCandidate):Promise<{passed:boolean;reason?:string}>;
  quota(candidate:ToolCandidate):Promise<{remaining:number;limit:number}>;
}
export interface ToolRecruitPolicy {
  dailyCandidateCap:number;allowedHosts:string[];dailySpendCapMicros:number;
}
const DEFAULT:ToolRecruitPolicy={dailyCandidateCap:40,allowedHosts:[],dailySpendCapMicros:0};

function allowedHttps(raw:string,hosts:string[]){
  try{
    const url=new URL(raw),host=url.hostname.toLowerCase();
    return url.protocol==='https:'&&!url.username&&!url.password&&
      hosts.some(allowed=>host===allowed.toLowerCase()||host.endsWith('.'+allowed.toLowerCase()))&&
      !host.includes(':')&&!/^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  }catch{return false;}
}
async function reserveDaily(pool:PgPool,wanted:number){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO hr_daily_discovery(day,candidates_discovered,senior_candidates,tool_candidates) VALUES(CURRENT_DATE,0,0,0) ON CONFLICT(day) DO NOTHING'
    );
    const r=await client.query<{candidates_discovered:number;tool_candidates:number}>(
      'SELECT candidates_discovered,tool_candidates FROM hr_daily_discovery WHERE day=CURRENT_DATE FOR UPDATE'
    );
    const total=Number(r.rows[0]?.candidates_discovered||0);
    const tools=Number(r.rows[0]?.tool_candidates||0);
    const count=Math.max(0,Math.min(40-tools,100-total,wanted));
    if(count)await client.query(
      'UPDATE hr_daily_discovery SET candidates_discovered=candidates_discovered+$1,tool_candidates=tool_candidates+$1,updated_at=now() WHERE day=CURRENT_DATE',
      [count]
    );
    await client.query('COMMIT');
    return count;
  }catch(error){await client.query('ROLLBACK');throw error;}
  finally{client.release();}
}
export async function recruitTools(
  pool:PgPool,tenantId:string,catalog:ToolCatalog,policy:ToolRecruitPolicy=DEFAULT
){
  const reserved=await reserveDaily(pool,Math.max(0,Math.min(40,policy.dailyCandidateCap)));
  if(!reserved)return {discovered:0,verified:0,tested:0,qualified:0,rejected:0,activated:0,note:'Daily 40-tool / 100-total discovery cap reached.'};
  const candidates=(await catalog.discover(reserved)).slice(0,reserved);
  const unused=reserved-candidates.length;
  if(unused){
    const c=await pool.connect();
    try{
      await c.query('BEGIN');
      await c.query(
        'UPDATE hr_daily_discovery SET candidates_discovered=GREATEST(0,candidates_discovered-$1),tool_candidates=GREATEST(0,tool_candidates-$1),updated_at=now() WHERE day=CURRENT_DATE',
        [unused]
      );
      await c.query('COMMIT');
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
  let verified=0,tested=0,qualified=0,rejected=0,estimatedSpendMicros=0;
  for(const candidate of candidates){
    if(!isCandidateWithinFreeTierPolicy(candidate,Math.max(0,policy.dailySpendCapMicros))){
      rejected++;continue;
    }
    if(!allowedHttps(candidate.apiBaseUrl,policy.allowedHosts)||
       !allowedHttps(candidate.docsUrl,policy.allowedHosts)){
      rejected++;continue;
    }
    const check=await catalog.verify(candidate);
    if(!check.verified){rejected++;continue;}
    verified++;
    const [sandbox,quota]=await Promise.all([
      catalog.sandboxTest(candidate),catalog.quota(candidate)
    ]);
    tested++;
    const costOk=estimatedSpendMicros+candidate.estimatedCostMicros<=Math.max(0,policy.dailySpendCapMicros);
    if(!sandbox.passed||quota.remaining<1||!costOk){rejected++;continue;}
    await withTenant(pool,{tenantId},async client=>{
      await client.query(
        `INSERT INTO tool_registry(
          tenant_id,name,provider,api_base_url,docs_url,capabilities,
          verify_status,test_status,evaluate_status,approval_status,active,
          quota_limit,quota_remaining,estimated_cost_micros,daily_cost_cap_micros,
          free_tier,metadata
        ) VALUES($1,$2,$3,$4,$5,$6::jsonb,'passed','passed','pending','pending',false,
          $7,$8,$9,$10,$11,$12::jsonb)
        ON CONFLICT(tenant_id,name) DO UPDATE SET
          verify_status='passed',test_status='passed',evaluate_status='pending',
          approval_status='pending',active=false,quota_limit=EXCLUDED.quota_limit,
          quota_remaining=EXCLUDED.quota_remaining,metadata=EXCLUDED.metadata`,
        [tenantId,candidate.name,candidate.provider,candidate.apiBaseUrl,candidate.docsUrl,
         JSON.stringify(candidate.capabilities),quota.limit,quota.remaining,
         candidate.estimatedCostMicros,policy.dailySpendCapMicros,candidate.freeTier,
         JSON.stringify({sandbox,quota,model:candidate.model||null,approvalRequired:true})]
      );
      await client.query(
        "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,'system:tool-hr','tool.candidate.created','tool',$2,$3::jsonb)",
        [tenantId,candidate.name,JSON.stringify({sandbox,quota})]
      );
    });
    qualified++;
    estimatedSpendMicros+=candidate.estimatedCostMicros;
  }
  return {discovered:candidates.length,verified,tested,qualified,rejected,estimatedSpendMicros,activated:0,
    note:'Candidates remain inactive and pending; owner approval is mandatory.'};
}
