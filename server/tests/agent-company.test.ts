import assert from 'node:assert/strict';
import {describe,it} from 'node:test';
import {buildCompanyReport,renderDepartmentWhatsApp,renderEmailHtml,renderWhatsApp} from '../reports/reporting.ts';
import {runDiscovery} from '../agents/hrLifecycle.ts';
import {calculateWorkerScalingPlan} from '../agents/agentHr.ts';
import {scoreSeniorCandidate,approveSeniorCandidate} from '../agents/seniorAgentRecruiter.ts';
import {canaryReplace,rollbackCanary} from '../agents/hrLifecycle.ts';
import {runNightJob,type NightOps} from '../agents/nightlyScheduler.ts';
import {buildAutonomousDailyReport,renderAutonomousJson,renderAutonomousText,renderAutonomousHtml,REPORT_DEPARTMENTS} from '../reports/autonomousTemplates.ts';
import type {PgPool} from '../agents/postgresQueue.ts';
describe('NEXORA autonomous company modules',()=>{
 it('ranks senior talent using quality, latency, reliability, cost and security',()=>{const strong=scoreSeniorCandidate({samples:30,p50LatencyMs:100,p95LatencyMs:250,qualityScore:0.99,uptimeRatio:0.999,failureRate:0.001,costPerSuccessMicros:0,testPassed:true,securityPassed:true},5000);const slow=scoreSeniorCandidate({samples:30,p50LatencyMs:2000,p95LatencyMs:4900,qualityScore:0.99,uptimeRatio:0.999,failureRate:0.001,costPerSuccessMicros:0,testPassed:true,securityPassed:true},5000);assert.ok(strong.score>slow.score);assert.equal(strong.speedScore,0.95);});
 it('does not invent a success rate when no tasks were measured',()=>{const r=buildCompanyReport({day:'2026-12-17',activeAgents:0,hired:0,retired:0,tasksCreated:0,succeeded:0,failed:0,successRate:null,costMicros:0,quotaUsed:null,quotaLimit:null,departments:[],goals:[],evidence:[]});assert.equal(r.successRate,null);assert.match(renderWhatsApp(r),/نامعلوم/);});
 it('marks department metrics as unavailable instead of inventing output counts',()=>{const text=renderDepartmentWhatsApp('2026-12-17',{department:'video',tasksCreated:0,succeeded:0,failed:0,deadLettered:0,outputs:null,verifiedEngagement:null,costMicros:0});assert.match(text,/دستیاب نہیں/);});
 it('escapes user-controlled HTML fields in email reports',()=>{const r=buildCompanyReport({day:'2026-12-17<script>',activeAgents:1,hired:0,retired:0,tasksCreated:1,succeeded:1,failed:0,successRate:null,costMicros:0,quotaUsed:null,quotaLimit:null,departments:[],goals:['<img src=x onerror=alert(1)>'],evidence:['safe']});const html=renderEmailHtml(r);assert.equal(html.includes('<script>'),false);assert.equal(html.includes('<img'),false);});
 it('discovers no more than 40 tools and never auto-activates them',async()=>{const statements:string[]=[];const client={query:async(sql:string)=>{statements.push(sql);return sql.startsWith('SELECT candidates_discovered')?({rows:[{candidates_discovered:0,tool_candidates:0}],rowCount:1}):({rows:[],rowCount:1});},release:()=>{}};const pool={query:async(sql:string)=>{statements.push(sql);return {rows:[],rowCount:1};},connect:async()=>client} as unknown as PgPool;const candidate={name:'Free test provider',provider:'test',apiBaseUrl:'https://api.example.test',docsUrl:'https://docs.example.test',capabilities:['text'],estimatedCostMicros:0,dailyQuota:50,freeTier:true};const result=await runDiscovery(pool,'00000000-0000-4000-8000-000000000001',{discover:async(limit)=>{assert.equal(limit,40);return [candidate];},verify:async()=>({verified:true}),sandboxTest:async()=>({passed:true,latencyMs:100,qualityScore:0.95}),quota:async()=>({remaining:50,limit:50})},{dailyDiscoveryTarget:40,maxDailySpendMicros:0,minQuality:0.8,maxLatencyMs:1000,minQuotaRemaining:1,allowedHosts:['example.test']});assert.equal(result.discovered,1);assert.equal(result.approvalPending,1);assert.equal(result.activated,0);assert.ok(statements.some(s=>s.includes('INSERT INTO tool_registry')));});
 it('runs a scheduled job only under its acquired lock and releases it',async()=>{const calls:string[]=[];const ops:NightOps={acquireLock:async()=>{calls.push('lock');return true;},releaseLock:async()=>{calls.push('unlock');},queueSweep:async()=>{calls.push('work');return {checked:1};},healthCheck:async()=>null,discoverTools:async()=>null,runProductionWork:async()=>null,retrySweep:async()=>null,hrReview:async()=>null,prepareReports:async()=>null,finalizeReports:async()=>null};const r=await runNightJob('queue_sweep',ops);assert.equal(r.status,'completed');assert.deepEqual(calls,['lock','work','unlock']);});
});

type FakeAgent={id:string;state:string;eligible?:boolean;};
function lifecyclePool(seed:FakeAgent[],failOn=''){
 const states=new Map(seed.map(x=>[x.id,{...x}]));const events:string[]=[];let snapshot:Map<string,FakeAgent>|null=null;
 const run=async<T=Record<string,unknown>>(sql:string,params:unknown[]=[]):Promise<{rows:T[];rowCount:number|null}>=>{
  const s=sql.trim();events.push(s);
  if(failOn&&s.includes(failOn))throw new Error('INJECTED_DB_FAILURE');
  if(s==='BEGIN'){snapshot=new Map([...states].map(([k,v])=>[k,{...v}]));return {rows:[],rowCount:0};}
  if(s==='COMMIT'){snapshot=null;return {rows:[],rowCount:0};}
  if(s==='ROLLBACK'){if(snapshot){states.clear();for(const [k,v] of snapshot)states.set(k,{...v});}snapshot=null;return {rows:[],rowCount:0};}
  if(s.startsWith('SELECT id,state FROM agents')){
   const id=String(params[1]??params[0]);const a=states.get(id);return {rows:(a?[{id:a.id,state:a.state}]:[]) as T[],rowCount:a?1:0};
  }
  if(s.startsWith("UPDATE agents SET state='testing'")){
   const id=String(params[1]??params[0]),a=states.get(id);const ok=!!a&&a.state==='candidate'&&a.eligible!==false;
   if(ok)a!.state='testing';return {rows:(ok?[{id}]:[]) as T[],rowCount:ok?1:0};
  }
  if(s.startsWith("UPDATE agents SET state='canary'")){const id=String(params[2]??params[1]),a=states.get(id);if(a)a.state='canary';return {rows:[],rowCount:a?1:0};}
  if(s.startsWith("UPDATE agents SET state='active',traffic_percent=$1")){const id=String(params[2]??params[1]),a=states.get(id);if(a)a.state='active';return {rows:[],rowCount:a?1:0};}
  if(s.startsWith("UPDATE agents SET state='active',traffic_percent=100")){const id=String(params[1]??params[0]),a=states.get(id);if(a)a.state='active';return {rows:[],rowCount:a?1:0};}
  if(s.startsWith("UPDATE agents SET state='quarantined'")){const id=String(params[1]??params[0]),a=states.get(id);if(a)a.state='quarantined';return {rows:[],rowCount:a?1:0};}
  if(s.startsWith('INSERT INTO audit_logs'))return {rows:[],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const client={query:run,release:()=>{events.push('RELEASE');}};
 const pool={query:run,connect:async()=>client} as unknown as PgPool;
 return {pool,states,events};
}
describe('Senior approval, canary and rollback lifecycle',()=>{
 it('approves only an eligible senior candidate into testing, never active',async()=>{
  const f=lifecyclePool([{id:'new',state:'candidate',eligible:true}]);
  const r=await approveSeniorCandidate(f.pool,'00000000-0000-4000-8000-000000000001','new','admin-1');
  assert.equal(r.state,'testing');assert.equal(f.states.get('new')?.state,'testing');
  assert.ok(f.events.some(x=>x.includes('agent.senior_approved'))||f.events.some(x=>x.startsWith('INSERT INTO audit_logs')));
 });
 it('rejects a candidate that fails senior gates and rolls back',async()=>{
  const f=lifecyclePool([{id:'weak',state:'candidate',eligible:false}]);
  await assert.rejects(()=>approveSeniorCandidate(f.pool,'00000000-0000-4000-8000-000000000001','weak','admin-1'),/SENIOR_CANDIDATE_GATES_NOT_MET/);
  assert.equal(f.states.get('weak')?.state,'candidate');assert.ok(f.events.includes('ROLLBACK'));
 });
 it('rejects an invalid canary percentage before changing state',async()=>{
  const f=lifecyclePool([{id:'old',state:'active'},{id:'new',state:'testing'}]);
  await assert.rejects(()=>canaryReplace(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1',26),/CANARY_PERCENT_OUT_OF_RANGE/);
  assert.equal(f.events.length,0);
 });
 it('moves a verified testing candidate to a 10 percent canary',async()=>{
  const f=lifecyclePool([{id:'old',state:'active'},{id:'new',state:'testing'}]);
  const r=await canaryReplace(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1',10);
  assert.equal(r.canaryPercent,10);assert.equal(f.states.get('new')?.state,'canary');assert.equal(f.states.get('old')?.state,'active');
 });
 it('rejects replacement if old agent is not active and rolls back',async()=>{
  const f=lifecyclePool([{id:'old',state:'paused'},{id:'new',state:'testing'}]);
  await assert.rejects(()=>canaryReplace(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1'),/REPLACEMENT_OR_ACTIVE_AGENT_STATE_INVALID/);
  assert.equal(f.states.get('new')?.state,'testing');assert.ok(f.events.includes('ROLLBACK'));
 });
 it('rejects canary replacement when database update fails and rolls back',async()=>{
  const f=lifecyclePool([{id:'old',state:'active'},{id:'new',state:'testing'}],"UPDATE agents SET state='active',traffic_percent=$1");
  await assert.rejects(()=>canaryReplace(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1'),/INJECTED_DB_FAILURE/);
  assert.equal(f.states.get('old')?.state,'active');assert.equal(f.states.get('new')?.state,'testing');assert.ok(f.events.includes('ROLLBACK'));
 });
 it('restores old agent to 100 percent and quarantines canary on rollback',async()=>{
  const f=lifecyclePool([{id:'old',state:'active'},{id:'new',state:'canary'}]);
  await rollbackCanary(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1','p95 latency regression');
  assert.equal(f.states.get('old')?.state,'active');assert.equal(f.states.get('new')?.state,'quarantined');assert.ok(f.events.some(x=>x.startsWith('INSERT INTO audit_logs')));
 });
 it('refuses rollback if the replacement is not currently canary',async()=>{
  const f=lifecyclePool([{id:'old',state:'active'},{id:'new',state:'testing'}]);
  await assert.rejects(()=>rollbackCanary(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1','test failure'),/CANARY_STATE_INVALID/);
  assert.equal(f.states.get('new')?.state,'testing');assert.ok(f.events.includes('ROLLBACK'));
 });
 it('rolls back all state changes when rollback persistence fails',async()=>{
  const f=lifecyclePool([{id:'old',state:'active'},{id:'new',state:'canary'}],"INSERT INTO audit_logs");
  await assert.rejects(()=>rollbackCanary(f.pool,'00000000-0000-4000-8000-000000000001','old','new','admin-1','audit failure'),/INJECTED_DB_FAILURE/);
  assert.equal(f.states.get('old')?.state,'active');assert.equal(f.states.get('new')?.state,'canary');assert.ok(f.events.includes('ROLLBACK'));
 });
});

describe('Autonomous human and technical reporting templates',()=>{
 it('includes all requested departments and preserves unknown values as null',()=>{
  const departments=REPORT_DEPARTMENTS.map(department=>({department,status:'PARTIAL' as const,tasksCreated:{value:null,unit:'tasks',status:'NOT_MEASURED' as const},tasksSucceeded:{value:null,unit:'tasks',status:'NOT_MEASURED' as const},tasksFailed:{value:null,unit:'tasks',status:'NOT_MEASURED' as const},outputs:{value:null,unit:'outputs',status:'NOT_CONNECTED' as const},verifiedViews:{value:null,unit:'views',status:'NOT_CONNECTED' as const},verifiedLikes:{value:null,unit:'likes',status:'NOT_CONNECTED' as const},costMicros:{value:null,unit:'micro-units',status:'NOT_MEASURED' as const},quotaUsed:{value:null,unit:'requests',status:'NOT_MEASURED' as const},quotaLimit:{value:null,unit:'requests',status:'NOT_MEASURED' as const},completedWork:[],blockedWork:['Provider not connected'],nextStep:'Connect an approved adapter'}));
  const r=buildAutonomousDailyReport({reportDay:'2026-12-18',generatedAt:'2026-12-18T06:00:00+05:00',companyStatus:'PARTIAL',humanSummary:{completed:[],blocked:['PostgreSQL not connected'],costAndQuota:['Unknown; not measured'],nextStep:'Run local integration tests'},technical:{files:['server/db/postgres/pool.ts'],apis:[],limits:['No provider adapter'],tests:[{name:'postgres integration',status:'NOT_RUN'}],notes:[]},departments,sources:['test fixture']});
  const json=renderAutonomousJson(r),text=renderAutonomousText(r),html=renderAutonomousHtml(r);
  assert.equal(JSON.parse(json).departments.length,8);
  assert.match(json,/"value": null/);assert.match(text,/نامعلوم/);assert.match(html,/نامعلوم/);
  assert.equal(REPORT_DEPARTMENTS.join(','),'video,image,website,app,writing,delivery,hr,accounting');
 });
});
it('runs senior discovery before general tool discovery under the nightly job lock',async()=>{
 const calls:string[]=[];
 const ops:NightOps={acquireLock:async()=>true,releaseLock:async()=>{calls.push('unlock');},queueSweep:async()=>null,healthCheck:async()=>null,discoverSeniorAgents:async()=>{calls.push('senior');return {candidates:1};},discoverTools:async()=>{calls.push('tools');return {candidates:2};},runProductionWork:async()=>null,retrySweep:async()=>null,hrReview:async()=>null,prepareReports:async()=>null,finalizeReports:async()=>null};
 const result=await runNightJob('tool_discovery',ops);
 assert.equal(result.status,'completed');assert.deepEqual(calls,['senior','tools','unlock']);
});


describe('HR worker scaling capacity and approval gates',()=>{
 it('caps the requested worker count and requires human approval',()=>{
  const plan=calculateWorkerScalingPlan({backlog:100,activeWorkers:2,maxWorkers:4,tasksPerWorker:10});
  assert.equal(plan.desiredWorkers,4);
  assert.equal(plan.additionalWorkers,2);
  assert.equal(plan.scaleRequested,true);
  assert.equal(plan.requiresHumanApproval,true);
  assert.equal(plan.status,'approval_required');
 });
 it('does not request scale when capacity is sufficient',()=>{
  const plan=calculateWorkerScalingPlan({backlog:5,activeWorkers:2,maxWorkers:4,tasksPerWorker:10});
  assert.equal(plan.scaleRequested,false);
  assert.equal(plan.additionalWorkers,0);
  assert.equal(plan.status,'within_capacity');
 });
 it('never exceeds the configured replica cap, even with a large backlog',()=>{
  const plan=calculateWorkerScalingPlan({backlog:10000,activeWorkers:1,maxWorkers:3,tasksPerWorker:10});
  assert.equal(plan.desiredWorkers,3);
  assert.equal(plan.additionalWorkers,2);
 });
 it('reports approval before any host scale action',()=>{
  const plan=calculateWorkerScalingPlan({backlog:40,activeWorkers:1,maxWorkers:5,tasksPerWorker:10,humanApprovalGranted:true});
  assert.equal(plan.status,'approved_for_host_action');
  assert.equal(plan.requiresHumanApproval,false);
 });
 it('rejects unsafe scaling limits and counters',()=>{
  assert.throws(()=>calculateWorkerScalingPlan({backlog:-1,activeWorkers:0,maxWorkers:4,tasksPerWorker:10}),/WORKER_BACKLOG_INVALID/);
  assert.throws(()=>calculateWorkerScalingPlan({backlog:1,activeWorkers:0,maxWorkers:65,tasksPerWorker:10}),/WORKER_SCALING_POLICY_INVALID/);
 });
});
