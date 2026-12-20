import type {Department,ToolCandidate} from './contracts.ts';
import type {PgPool} from './postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {isCandidateWithinFreeTierPolicy} from './recruitmentPolicy.ts';

export interface SeniorBenchmark {
  samples:number;p50LatencyMs:number;p95LatencyMs:number;qualityScore:number;
  uptimeRatio:number;failureRate:number;costPerSuccessMicros:number;
  testPassed:boolean;securityPassed:boolean;reason?:string;
}
export interface SeniorCatalog {
  discover(limit:number):Promise<ToolCandidate[]>;
  verify(candidate:ToolCandidate):Promise<{verified:boolean;reason?:string}>;
  benchmark(candidate:ToolCandidate):Promise<SeniorBenchmark>;
  quota(candidate:ToolCandidate):Promise<{remaining:number;limit:number}>;
}
export interface SeniorRecruitPolicy {
  dailyCandidateCap:number;dailySpendCapMicros:number;minSamples:number;minScore:number;
  seniorScore:number;maxP95LatencyMs:number;minUptimeRatio:number;maxFailureRate:number;
  minQuota:number;allowedHosts:string[];
}
const DEFAULT:SeniorRecruitPolicy={
  dailyCandidateCap:60,dailySpendCapMicros:0,minSamples:20,minScore:0.82,
  seniorScore:0.92,maxP95LatencyMs:5000,minUptimeRatio:0.99,
  maxFailureRate:0.02,minQuota:1,allowedHosts:[]
};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
function safeUrl(raw:string,allowlist:string[]){
  try{
    const u=new URL(raw),h=u.hostname.toLowerCase();
    if(u.protocol!=='https:'||u.username||u.password||!allowlist.length||
      h==='localhost'||h.endsWith('.local')||h.endsWith('.internal')||
      h==='169.254.169.254'||h.startsWith('10.')||h.startsWith('192.168.')||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)||h.includes(':'))return false;
    return allowlist.some(x=>h===x.toLowerCase()||h.endsWith('.'+x.toLowerCase()));
  }catch{return false;}
}
function departmentFor(c:ToolCandidate):Department{
  if(c.department)return c.department;
  const caps=c.capabilities.map(x=>x.toLowerCase());
  for(const name of ['video','image','website','app','writing','delivery','files','qa','accounting','research'] as Department[])
    if(caps.includes(name))return name;
  return 'research';
}
export function scoreSeniorCandidate(b:SeniorBenchmark,maxP95LatencyMs:number){
  const speed=clamp(1-b.p95LatencyMs/Math.max(1,maxP95LatencyMs));
  const quality=clamp(b.qualityScore);
  const reliability=clamp(b.uptimeRatio)*(1-clamp(b.failureRate));
  const cost=clamp(1-b.costPerSuccessMicros/Math.max(1,1000000));
  const safety=b.securityPassed?1:0;
  return {
    score:Number((quality*.35+speed*.25+reliability*.20+cost*.10+safety*.10).toFixed(4)),
    speedScore:Number(speed.toFixed(4)),qualityScore:Number(quality.toFixed(4)),
    reliabilityScore:Number(reliability.toFixed(4)),costScore:Number(cost.toFixed(4)),safetyScore:safety
  };
}
async function reserveSenior(pool:PgPool,wanted:number){
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    await c.query(
      'INSERT INTO hr_daily_discovery(day,candidates_discovered,senior_candidates,tool_candidates) VALUES(CURRENT_DATE,0,0,0) ON CONFLICT(day) DO NOTHING'
    );
    const r=await c.query<{candidates_discovered:number;senior_candidates:number}>(
      'SELECT candidates_discovered,senior_candidates FROM hr_daily_discovery WHERE day=CURRENT_DATE FOR UPDATE'
    );
    const total=Number(r.rows[0]?.candidates_discovered||0);
    const senior=Number(r.rows[0]?.senior_candidates||0);
    const count=Math.max(0,Math.min(60-senior,100-total,wanted));
    if(count)await c.query(
      'UPDATE hr_daily_discovery SET candidates_discovered=candidates_discovered+$1,senior_candidates=senior_candidates+$1,updated_at=now() WHERE day=CURRENT_DATE',
      [count]
    );
    await c.query('COMMIT');
    return count;
  }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
}
async function releaseUnused(pool:PgPool,count:number){
  if(!count)return;
  await pool.query(
    'UPDATE hr_daily_discovery SET candidates_discovered=GREATEST(0,candidates_discovered-$1),senior_candidates=GREATEST(0,senior_candidates-$1),updated_at=now() WHERE day=CURRENT_DATE',
    [count]
  );
}
async function audit(pool:PgPool,tenantId:string,event:string,id:string,details:Record<string,unknown>){
  await withTenant(pool,{tenantId},client=>client.query(
    "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,'system:senior-hr',$2,'agent',$3,$4::jsonb)",
    [tenantId,event,id,JSON.stringify(details)]
  ));
}
export async function recruitSeniorAgents(
  pool:PgPool,tenantId:string,catalog:SeniorCatalog,policy:SeniorRecruitPolicy=DEFAULT
){
  const reserved=await reserveSenior(pool,Math.max(0,Math.min(60,policy.dailyCandidateCap)));
  if(!reserved)return {discovered:0,verified:0,benchmarked:0,seniorCandidates:0,standardCandidates:0,rejected:0,activated:0,estimatedSpendMicros:0,note:'Daily senior 60 / total 100 discovery cap reached.'};
  const candidates=(await catalog.discover(reserved)).slice(0,reserved);
  await releaseUnused(pool,reserved-candidates.length);
  let verified=0,benchmarked=0,seniorCandidates=0,standardCandidates=0,rejected=0,spend=0;
  for(const candidate of candidates){
    if(!isCandidateWithinFreeTierPolicy(candidate,Math.max(0,policy.dailySpendCapMicros))){
      rejected++;await audit(pool,tenantId,'senior_candidate.rejected',candidate.name,{reason:'Free-tier, zero-cost or quota policy rejected candidate'});continue;
    }
    if(!safeUrl(candidate.apiBaseUrl,policy.allowedHosts)||!safeUrl(candidate.docsUrl,policy.allowedHosts)){
      rejected++;await audit(pool,tenantId,'senior_candidate.rejected',candidate.name,{reason:'HTTPS host allowlist rejected URL'});continue;
    }
    const check=await catalog.verify(candidate);
    if(!check.verified){rejected++;await audit(pool,tenantId,'senior_candidate.rejected',candidate.name,{reason:check.reason||'verification failed'});continue;}
    verified++;
    const [benchmark,quota]=await Promise.all([catalog.benchmark(candidate),catalog.quota(candidate)]);
    benchmarked++;
    const scores=scoreSeniorCandidate(benchmark,policy.maxP95LatencyMs);
    const withinBudget=candidate.estimatedCostMicros<=Math.max(0,policy.dailySpendCapMicros-spend);
    const passed=benchmark.testPassed&&benchmark.securityPassed&&
      benchmark.samples>=policy.minSamples&&benchmark.p95LatencyMs<=policy.maxP95LatencyMs&&
      benchmark.uptimeRatio>=policy.minUptimeRatio&&benchmark.failureRate<=policy.maxFailureRate&&
      quota.remaining>=policy.minQuota&&withinBudget&&scores.score>=policy.minScore;
    if(!passed){
      rejected++;await audit(pool,tenantId,'senior_candidate.rejected',candidate.name,{benchmark,scores,quota,reason:'Quality, reliability, cost, quota or security gate failed'});continue;
    }
    const senior=scores.score>=policy.seniorScore&&scores.speedScore>=0.85;
    const department=departmentFor(candidate);
    await withTenant(pool,{tenantId},async client=>{
      await client.query(
        `INSERT INTO tool_registry(
          tenant_id,name,provider,api_base_url,docs_url,capabilities,
          verify_status,test_status,evaluate_status,approval_status,active,
          quota_limit,quota_remaining,estimated_cost_micros,daily_cost_cap_micros,
          free_tier,metadata
        ) VALUES($1,$2,$3,$4,$5,$6::jsonb,'passed','passed','passed','pending',false,
          $7,$8,$9,$10,$11,$12::jsonb)
        ON CONFLICT(tenant_id,name) DO UPDATE SET
          verify_status='passed',test_status='passed',evaluate_status='passed',
          approval_status='pending',active=false,quota_limit=EXCLUDED.quota_limit,
          quota_remaining=EXCLUDED.quota_remaining,metadata=EXCLUDED.metadata`,
        [tenantId,candidate.name,candidate.provider,candidate.apiBaseUrl,candidate.docsUrl,
         JSON.stringify(candidate.capabilities),quota.limit,quota.remaining,
         candidate.estimatedCostMicros,policy.dailySpendCapMicros,candidate.freeTier,
         JSON.stringify({benchmark,scores,senior,model:candidate.model||null})]
      );
      await client.query(
        `INSERT INTO agents(
          tenant_id,name,department,provider,model,state,capabilities,cost_micros,
          daily_cost_cap_micros,performance_score,traffic_percent,last_evaluated_at,
          speed_score,quality_score,reliability_score,senior_tier,benchmark_version,
          verified_sample_count,median_latency_ms,p95_latency_ms,fail_rate,cost_per_success_micros
        ) VALUES($1,$2,$3,$4,$5,'candidate',$6::jsonb,$7,$8,$9,0,now(),$10,$11,$12,$13,'v1',$14,$15,$16,$17,$18)
        ON CONFLICT(tenant_id,provider,name) DO UPDATE SET
          state='candidate',performance_score=EXCLUDED.performance_score,
          speed_score=EXCLUDED.speed_score,quality_score=EXCLUDED.quality_score,
          reliability_score=EXCLUDED.reliability_score,senior_tier=EXCLUDED.senior_tier,
          verified_sample_count=EXCLUDED.verified_sample_count,
          median_latency_ms=EXCLUDED.median_latency_ms,p95_latency_ms=EXCLUDED.p95_latency_ms,
          fail_rate=EXCLUDED.fail_rate,cost_per_success_micros=EXCLUDED.cost_per_success_micros,
          last_evaluated_at=now(),updated_at=now()`,
        [tenantId,candidate.name,department,candidate.provider,candidate.model||'',
         JSON.stringify(candidate.capabilities),candidate.estimatedCostMicros,
         policy.dailySpendCapMicros,scores.score,scores.speedScore,scores.qualityScore,
         scores.reliabilityScore,senior,benchmark.samples,benchmark.p50LatencyMs,
         benchmark.p95LatencyMs,benchmark.failureRate,benchmark.costPerSuccessMicros]
      );
      await client.query(
        "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,'system:senior-hr','senior_candidate.qualified','agent',$2,$3::jsonb)",
        [tenantId,candidate.name,JSON.stringify({department,senior,scores,benchmark})]
      );
    });
    spend+=candidate.estimatedCostMicros;
    if(senior)seniorCandidates++;else standardCandidates++;
  }
  return {discovered:candidates.length,verified,benchmarked,seniorCandidates,standardCandidates,rejected,activated:0,estimatedSpendMicros:spend,note:'All candidates remain inactive; explicit administrator approval and canary testing are required.'};
}
export async function approveSeniorCandidate(
  pool:PgPool,tenantId:string,agentId:string,adminId:string
){
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query(
      "UPDATE agents SET state='testing',updated_at=now() WHERE tenant_id=$1 AND id=$2 AND state='candidate' AND performance_score>=0.82 AND speed_score>=0.5 AND quality_score>=0.8 AND reliability_score>=0.8 AND senior_tier=true RETURNING id",
      [tenantId,agentId]
    );
    if(r.rowCount!==1)throw new Error('SENIOR_CANDIDATE_GATES_NOT_MET');
    await client.query(
      "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,$2,'agent.senior_approved','agent',$3,'{}'::jsonb)",
      [tenantId,adminId,agentId]
    );
    return {agentId,state:'testing',note:'Not active; canary approval remains separate.'};
  });
}
