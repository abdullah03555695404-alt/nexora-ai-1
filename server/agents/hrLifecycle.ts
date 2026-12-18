import type {ToolCandidate,ToolEvaluation} from './contracts.ts';
import type {PgPool} from './postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
export interface ToolCatalog {discover(limit:number):Promise<ToolCandidate[]>;verify(candidate:ToolCandidate):Promise<{verified:boolean;reason?:string}>;sandboxTest(candidate:ToolCandidate):Promise<{passed:boolean;latencyMs:number;qualityScore:number;reason?:string}>;quota(candidate:ToolCandidate):Promise<{remaining:number;limit:number}>;}
export interface HiringPolicy {dailyDiscoveryTarget:number;maxDailySpendMicros:number;minQuality:number;maxLatencyMs:number;minQuotaRemaining:number;allowedHosts:string[];}
const DEFAULT:HiringPolicy={dailyDiscoveryTarget:100,maxDailySpendMicros:0,minQuality:0.8,maxLatencyMs:15000,minQuotaRemaining:1,allowedHosts:[]};
function allowedHttps(raw:string,allowlist:string[]){try{const u=new URL(raw),h=u.hostname.toLowerCase();if(u.protocol!=='https:'||u.username||u.password||!allowlist.length)return false;if(h==='localhost'||h.endsWith('.local')||h.endsWith('.internal')||h==='0.0.0.0'||h==='169.254.169.254'||h.startsWith('10.')||h.startsWith('192.168.')||/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)||h.includes(':'))return false;return allowlist.some(x=>h===x.toLowerCase()||h.endsWith('.'+x.toLowerCase()));}catch{return false;}}
async function reserveDailyDiscovery(pool:PgPool,requested:number){const c=await pool.connect();try{await c.query('BEGIN');await c.query('INSERT INTO hr_daily_discovery(day,candidates_discovered) VALUES(CURRENT_DATE,0) ON CONFLICT(day) DO NOTHING');const q=await c.query<{candidates_discovered:number}>('SELECT candidates_discovered FROM hr_daily_discovery WHERE day=CURRENT_DATE FOR UPDATE');const used=Number(q.rows[0]?.candidates_discovered||0);const reserved=Math.max(0,Math.min(100-used,requested));if(reserved)await c.query('UPDATE hr_daily_discovery SET candidates_discovered=candidates_discovered+$1 WHERE day=CURRENT_DATE',[reserved]);await c.query('COMMIT');return reserved;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
async function releaseUnusedDiscovery(pool:PgPool,count:number){if(count>0)await pool.query('UPDATE hr_daily_discovery SET candidates_discovered=GREATEST(0,candidates_discovered-$1) WHERE day=CURRENT_DATE',[count]);}
export async function runDiscovery(pool:PgPool,catalog:ToolCatalog,policy:HiringPolicy=DEFAULT){const requested=Math.min(100,Math.max(1,policy.dailyDiscoveryTarget));const reserved=await reserveDailyDiscovery(pool,requested);if(!reserved)return {discovered:0,verified:0,tested:0,approvalPending:0,rejected:0,activated:0,estimatedSpendMicros:0,note:'Daily discovery cap of 100 candidates has been reached.'};const candidates=(await catalog.discover(reserved)).slice(0,reserved);await releaseUnusedDiscovery(pool,reserved-candidates.length);let discovered=0,verified=0,tested=0,pending=0,rejected=0,estimatedSpendMicros=0;
for(const c of candidates){discovered++;const v=await catalog.verify(c);if(!v.verified){rejected++;await audit(pool,'system:hr','hr.rejected','tool',c.name,{stage:'verify',reason:v.reason});continue;}verified++;
const [t,q]=await Promise.all([catalog.sandboxTest(c),catalog.quota(c)]);tested++;const e:ToolEvaluation={verified:true,testPassed:t.passed,latencyMs:t.latencyMs,qualityScore:t.qualityScore,estimatedCostMicros:c.estimatedCostMicros,quotaRemaining:q.remaining,reason:t.reason};
const withinBudget=e.estimatedCostMicros<=Math.max(0,policy.maxDailySpendMicros-estimatedSpendMicros);
const safe=e.testPassed&&e.qualityScore>=policy.minQuality&&e.latencyMs<=policy.maxLatencyMs&&e.quotaRemaining>=policy.minQuotaRemaining&&withinBudget&&allowedHttps(c.apiBaseUrl,policy.allowedHosts)&&allowedHttps(c.docsUrl,policy.allowedHosts);
if(!safe){rejected++;await audit(pool,'system:hr','hr.rejected','tool',c.name,{stage:'evaluate',evaluation:e,reason:'quality, latency, quota, cumulative cost budget, or HTTPS host allowlist gate failed'});continue;}
await pool.query("INSERT INTO tool_registry(name,provider,api_base_url,docs_url,capabilities,verify_status,test_status,evaluate_status,approval_status,quota_limit,quota_remaining,estimated_cost_micros,daily_cost_cap_micros,free_tier,metadata) VALUES($1,$2,$3,$4,$5::jsonb,'passed','passed','passed','pending',$6,$7,$8,$9,$10,$11::jsonb) ON CONFLICT(name) DO UPDATE SET verify_status='passed',test_status='passed',evaluate_status='passed',approval_status='pending',quota_limit=EXCLUDED.quota_limit,quota_remaining=EXCLUDED.quota_remaining,estimated_cost_micros=EXCLUDED.estimated_cost_micros,daily_cost_cap_micros=EXCLUDED.daily_cost_cap_micros,metadata=EXCLUDED.metadata",[c.name,c.provider,c.apiBaseUrl,c.docsUrl,JSON.stringify(c.capabilities),q.limit,q.remaining,c.estimatedCostMicros,policy.maxDailySpendMicros,c.freeTier,JSON.stringify({evaluation:e})]);
estimatedSpendMicros+=c.estimatedCostMicros;await audit(pool,'system:hr','hr.approval_required','tool',c.name,{evaluation:e});pending++;}
return {discovered,verified,tested,approvalPending:pending,rejected,activated:0,estimatedSpendMicros,note:'No tool is activated until an administrator approves it.'};}
export async function approveTool(
  pool:PgPool,tenantId:string,name:string,adminId:string,approved:boolean
){
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query(
      "UPDATE tool_registry SET approval_status=$1,active=$2,updated_at=now() WHERE tenant_id=$3 AND name=$4 AND verify_status='passed' AND test_status='passed' AND evaluate_status='passed' AND quota_remaining>0 AND estimated_cost_micros<=daily_cost_cap_micros RETURNING id",
      [approved?'approved':'rejected',approved,tenantId,name]
    );
    if(!r.rowCount)throw new Error('APPROVAL_GATES_NOT_MET');
    await client.query(
      "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,$3,'tool',$4,'{}'::jsonb)",
      [tenantId,adminId,approved?'tool.approved':'tool.rejected',name]
    );
    return {name,approved};
  });
}
export async function canaryReplace(
  pool:PgPool,tenantId:string,oldAgentId:string,newAgentId:string,adminId:string,canaryPercent=10
){
  if(!oldAgentId||!newAgentId||!adminId||oldAgentId===newAgentId)throw new Error('INVALID_REPLACEMENT_IDENTITIES');
  if(!Number.isInteger(canaryPercent)||canaryPercent<1||canaryPercent>25)throw new Error('CANARY_PERCENT_OUT_OF_RANGE');
  return withTenant(pool,{tenantId},async client=>{
    const n=await client.query<{id:string;state:string}>(
      'SELECT id,state FROM agents WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenantId,newAgentId]
    );
    const o=await client.query<{id:string;state:string}>(
      'SELECT id,state FROM agents WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenantId,oldAgentId]
    );
    if(!n.rows[0]||!o.rows[0]||n.rows[0].state!=='testing'||o.rows[0].state!=='active')
      throw new Error('REPLACEMENT_OR_ACTIVE_AGENT_STATE_INVALID');
    await client.query(
      "UPDATE agents SET state='canary',traffic_percent=$1,updated_at=now() WHERE tenant_id=$2 AND id=$3",
      [canaryPercent,tenantId,newAgentId]
    );
    await client.query(
      "UPDATE agents SET state='active',traffic_percent=$1,updated_at=now() WHERE tenant_id=$2 AND id=$3",
      [100-canaryPercent,tenantId,oldAgentId]
    );
    await client.query(
      "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'agent.canary_started','agent',$3,$4::jsonb)",
      [tenantId,adminId,newAgentId,JSON.stringify({replacing:oldAgentId,canaryPercent})]
    );
    return {oldAgentId,newAgentId,canaryPercent,state:'canary'};
  });
}
export async function rollbackCanary(
  pool:PgPool,tenantId:string,oldAgentId:string,newAgentId:string,adminId:string,reason:string
){
  if(!oldAgentId||!newAgentId||!adminId||oldAgentId===newAgentId||!reason.trim())
    throw new Error('INVALID_ROLLBACK_ARGUMENTS');
  return withTenant(pool,{tenantId},async client=>{
    const o=await client.query<{id:string;state:string}>(
      'SELECT id,state FROM agents WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenantId,oldAgentId]
    );
    const n=await client.query<{id:string;state:string}>(
      'SELECT id,state FROM agents WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenantId,newAgentId]
    );
    if(!o.rows[0]||!n.rows[0]||o.rows[0].state!=='active'||n.rows[0].state!=='canary')
      throw new Error('CANARY_STATE_INVALID');
    await client.query(
      "UPDATE agents SET state='active',traffic_percent=100,updated_at=now() WHERE tenant_id=$1 AND id=$2",
      [tenantId,oldAgentId]
    );
    await client.query(
      "UPDATE agents SET state='quarantined',traffic_percent=0,updated_at=now() WHERE tenant_id=$1 AND id=$2",
      [tenantId,newAgentId]
    );
    await client.query(
      "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'agent.canary_rollback','agent',$3,$4::jsonb)",
      [tenantId,adminId,newAgentId,JSON.stringify({restored:oldAgentId,reason})]
    );
  });
}
async function audit(pool:PgPool,actor:string,event:string,type:string,id:string,details:Record<string,unknown>){await pool.query("INSERT INTO audit_logs(actor,event,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5::jsonb)",[actor,event,type,id,JSON.stringify(details)]);}
