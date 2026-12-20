import test from 'node:test';
import assert from 'node:assert/strict';
import {orchestrateCompanyGoal} from '../agents/companyOrchestrator.ts';
import type {PgPool} from '../agents/postgresQueue.ts';

test('an existing idempotency key returns its durable run without calling the model planner',async()=>{
  let plannerCalled=false;
  const existing={id:'run-existing',status:'queued',plan:[{kind:'writing'}]};
  const client={
    query:async<T=Record<string,unknown>>(sql:string):Promise<{rows:T[];rowCount:number|null}>=>{
      if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[],rowCount:0};
      if(sql.includes("set_config('app.tenant_id'"))return {rows:[],rowCount:1};
      if(sql.includes('SELECT id,status,plan FROM company_runs'))
        return {rows:[existing] as T[],rowCount:1};
      throw new Error('UNEXPECTED_QUERY');
    },
    release:()=>{}
  };
  const pool={connect:async()=>client,query:client.query} as unknown as PgPool;
  const result=await orchestrateCompanyGoal(pool,{
    tenantId:'00000000-0000-4000-8000-000000000001',
    ownerId:'owner-1',goal:'Create a research report',idempotencyKey:'goal-idem-001'
  },async()=>{plannerCalled=true;throw new Error('PLANNER_SHOULD_NOT_RUN');});
  assert.equal(plannerCalled,false);
  assert.deepEqual(result,{runId:'run-existing',status:'queued',plan:existing.plan,created:false});
});
