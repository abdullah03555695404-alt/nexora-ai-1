import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';

const url=process.env.TEST_DATABASE_URL;
test('tenant isolation, atomic claims, idempotency, rollback, lease recovery and budget guard',
  {skip:!url?'Requires disposable PostgreSQL 15+ TEST_DATABASE_URL':false},async()=>{
    process.env.DATABASE_URL=url!;
    process.env.PG_SSL=process.env.TEST_PG_SSL||'false';
    const [{getPostgresPool,closePostgresPool},{runPostgresMigrations},
      {provisionTenantForOwner},{withTenant},
      {claimTenantTask,recoverTenantLeases,reserveTenantBudget,settleTenantBudget},
      {queueSocialPost,confirmSocialPost,scheduleApprovedSocialPost,publishOneSocialPost,blockedSocialAdapters}]=await Promise.all([
      import('../db/postgres/pool.ts'),import('../db/postgres/migrate.ts'),
      import('../db/postgres/tenantIdentity.ts'),import('../db/postgres/tenant.ts'),
      import('../agents/tenantQueue.ts'),
      import('../social/socialPosting.ts')
    ]);
    const pool=await getPostgresPool();
    const suffix=randomUUID().slice(0,8);
    const ownerA='test-owner-a-'+suffix,ownerB='test-owner-b-'+suffix;
    const tenantA=await provisionTenantForOwner(pool,{userId:ownerA,name:'Tenant A',slug:'test-a-'+suffix});
    const tenantB=await provisionTenantForOwner(pool,{userId:ownerB,name:'Tenant B',slug:'test-b-'+suffix});
    const taskId=randomUUID(),rollbackId=randomUUID(),claimId=randomUUID();
    process.env.NEXORA_PUBLIC_URL='https://nexora.example';
    try{
      const migration=await runPostgresMigrations();
      assert.ok(migration.skipped.includes('001_initial_schema'));
      assert.ok(migration.skipped.includes('002_multi_tenant_rls'));

      await withTenant(pool,{tenantId:tenantA},async client=>{
        await client.query(
          `INSERT INTO tasks(id,tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
           VALUES($1,$2,$3,'research','research','isolation test','test prompt',$4)`,
          [taskId,tenantA,ownerA,'idem-'+suffix]
        );
      });

      const hidden=await withTenant(pool,{tenantId:tenantB},client=>
        client.query('SELECT id FROM tasks WHERE id=$1',[taskId])
      );
      assert.equal(hidden.rows.length,0,'tenant B must not read tenant A task');

      await assert.rejects(
        withTenant(pool,{tenantId:tenantB},client=>client.query(
          `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
           VALUES($1,$2,'research','research','forbidden','forbidden',$3)`,
          [tenantA,ownerB,'cross-write-'+suffix]
        )),
        /row-level security|violates row-level security/i
      );

      const duplicateCounts=await withTenant(pool,{tenantId:tenantA},async client=>{
        const first=await client.query(
          `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
           VALUES($1,$2,'research','research','one','one',$3)
           ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING id`,
          [tenantA,ownerA,'same-'+suffix]
        );
        const second=await client.query(
          `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
           VALUES($1,$2,'research','research','two','two',$3)
           ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING id`,
          [tenantA,ownerA,'same-'+suffix]
        );
        return [first.rowCount,second.rowCount];
      });
      assert.deepEqual(duplicateCounts,[1,0]);
      await withTenant(pool,{tenantId:tenantA},client=>
        client.query("UPDATE tasks SET state='cancelled' WHERE tenant_id=$1",[tenantA])
      );

      await assert.rejects(withTenant(pool,{tenantId:tenantA},async client=>{
        await client.query(
          `INSERT INTO tasks(id,tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
           VALUES($1,$2,$3,'research','research','rollback','rollback',$4)`,
          [rollbackId,tenantA,ownerA,'rollback-'+suffix]
        );
        throw new Error('FORCED_ROLLBACK');
      }),/FORCED_ROLLBACK/);
      const rolled=await withTenant(pool,{tenantId:tenantA},client=>
        client.query('SELECT id FROM tasks WHERE id=$1',[rollbackId])
      );
      assert.equal(rolled.rows.length,0);

      await withTenant(pool,{tenantId:tenantA},client=>client.query(
        `INSERT INTO tasks(id,tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
         VALUES($1,$2,$3,'research','research','claim','claim',$4)`,
        [claimId,tenantA,ownerA,'claim-'+suffix]
      ));
      const claims=await Promise.all([
        claimTenantTask(pool,tenantA,'worker-a-'+suffix,30),
        claimTenantTask(pool,tenantA,'worker-b-'+suffix,30)
      ]);
      assert.equal(claims.filter(Boolean).length,1,'one queued task can be claimed once');

      await withTenant(pool,{tenantId:tenantA},client=>client.query(
        "UPDATE tasks SET lease_until=now()-interval '1 second' WHERE id=$1",[claimId]
      ));
      const recovered=await recoverTenantLeases(pool,tenantA,20);
      assert.equal(recovered.recovered,1,'expired lease is recovered after worker restart');

      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'negative-cost-'+suffix,
        estimatedCostMicros:-1,estimatedTokens:0
      }),/BUDGET_ESTIMATED_COST_INVALID/);
      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'unsafe-tokens-'+suffix,
        estimatedCostMicros:0,estimatedTokens:Number.MAX_SAFE_INTEGER+1
      }),/BUDGET_ESTIMATED_TOKENS_INVALID/);
      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'bad key '+suffix,
        estimatedCostMicros:0,estimatedTokens:0
      }),/BUDGET_IDEMPOTENCY_KEY_INVALID/);

      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'over-budget-'+suffix,
        estimatedCostMicros:1,estimatedTokens:0
      }),/TENANT_DAILY_SPEND_BUDGET_EXCEEDED/);

      await withTenant(pool,{tenantId:tenantA},client=>client.query(
        'UPDATE tenants SET daily_spend_cap_micros=1000,daily_token_cap=100 WHERE id=$1',[tenantA]
      ));
      const reservation=await reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'budget-reserve-'+suffix,
        estimatedCostMicros:600,estimatedTokens:60
      });
      const duplicateReservation=await reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'budget-reserve-'+suffix,
        estimatedCostMicros:600,estimatedTokens:60
      });
      assert.equal(reservation.id,duplicateReservation.id,'budget reservation is idempotent');
      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'budget-reserve-'+suffix,
        estimatedCostMicros:599,estimatedTokens:60
      }),/BUDGET_IDEMPOTENCY_KEY_CONFLICT/);
      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'budget-over-cap-'+suffix,
        estimatedCostMicros:401,estimatedTokens:0
      }),/TENANT_DAILY_SPEND_BUDGET_EXCEEDED/);
      await assert.rejects(reserveTenantBudget(pool,{
        tenantId:tenantA,idempotencyKey:'tokens-over-cap-'+suffix,
        estimatedCostMicros:0,estimatedTokens:41
      }),/TENANT_DAILY_TOKEN_BUDGET_EXCEEDED/);
      await settleTenantBudget(pool,{
        tenantId:tenantA,provider:'test-provider',model:'test-model',
        idempotencyKey:'budget-reserve-'+suffix,tokensIn:10,tokensOut:10,costMicros:500
      });
      await assert.rejects(settleTenantBudget(pool,{
        tenantId:tenantA,provider:'test-provider',model:'test-model',
        idempotencyKey:'budget-reserve-'+suffix,tokensIn:10,tokensOut:10,costMicros:500
      }),/BUDGET_RESERVATION_NOT_FOUND_OR_ALREADY_SETTLED/);
      const {budgetSnapshot}=await import('../agents/agentHr.ts');
      const telemetry=await budgetSnapshot(ownerA);
      assert.equal(telemetry.spentCostMicros,500);
      assert.equal(telemetry.usedTokens,20);
      assert.equal(telemetry.remainingSpendMicros,500);
      assert.equal(telemetry.remainingTokens,80);
      const previousMaxReplicas=process.env.NEXORA_WORKER_MAX_REPLICAS;
      process.env.NEXORA_WORKER_MAX_REPLICAS='4';
      try{
        await withTenant(pool,{tenantId:tenantA},async client=>{
          for(let index=0;index<16;index++){
            await client.query(
              `INSERT INTO tasks(tenant_id,owner_id,department,kind,title,prompt,idempotency_key)
               VALUES($1,$2,'research','research',$3,'scaling telemetry test',$4)`,
              [tenantA,ownerA,'scale-task-'+index,'scale-'+suffix+'-'+index]
            );
          }
          await client.query(
            `INSERT INTO worker_leases(tenant_id,worker_id,state,heartbeat_at,lease_until,metadata)
             VALUES($1,$2,'running',now(),now()+interval '2 minutes','{}'::jsonb)`,
            [tenantA,'scale-worker-'+suffix]
          );
        });
        const {hrStatus}=await import('../agents/agentHr.ts');
        const hr=await hrStatus(ownerA);
        assert.equal(hr.scalingTelemetry.activeWorkers,1);
        assert.equal(hr.scalingTelemetry.backlog,17);
        assert.equal(hr.scalingTelemetry.desiredWorkers,3);
        assert.equal(hr.scalingTelemetry.additionalWorkers,2);
        assert.equal(hr.scalingTelemetry.status,'approval_required');
        assert.equal(hr.scalingTelemetry.requiresHumanApproval,true);
      }finally{
        if(previousMaxReplicas===undefined)delete process.env.NEXORA_WORKER_MAX_REPLICAS;
        else process.env.NEXORA_WORKER_MAX_REPLICAS=previousMaxReplicas;
      }

      const post=await queueSocialPost(pool,{
        tenantId:tenantA,platform:'youtube',idempotencyKey:'social-'+suffix,
        content:{text:'Integration test only; never sent to a platform.'}
      });
      const duplicatePost=await queueSocialPost(pool,{
        tenantId:tenantA,platform:'youtube',idempotencyKey:'social-'+suffix,
        content:{title:'duplicate'}
      });
      assert.equal(post.id,duplicatePost.id);
      assert.equal(duplicatePost.created,false);
      assert.ok(post.confirmationUrl);
      const confirmationToken=new URL(post.confirmationUrl!).searchParams.get('token')!;
      await confirmSocialPost(pool,{tenantId:tenantA,postId:post.id,token:confirmationToken});
      await scheduleApprovedSocialPost(pool,{tenantId:tenantA,postId:post.id,scheduledAt:new Date(Date.now()-1000).toISOString()});
      const blockedPublish=await publishOneSocialPost(pool,tenantA,blockedSocialAdapters());
      assert.equal(blockedPublish.status,'retry_scheduled','missing OAuth adapter must never publish');
      const postState=await withTenant(pool,{tenantId:tenantA},client=>
        client.query<{status:string}>('SELECT status FROM social_posts WHERE tenant_id=$1 AND id=$2',[tenantA,post.id])
      );
      assert.equal(postState.rows[0].status,'approved');
    }finally{
      await withTenant(pool,{tenantId:tenantA},async client=>{
        await client.query('DELETE FROM audit_logs WHERE tenant_id=$1',[tenantA]);
        await client.query('DELETE FROM social_posts WHERE tenant_id=$1',[tenantA]);
        await client.query('DELETE FROM dead_letter_queue WHERE tenant_id=$1',[tenantA]);
        await client.query('DELETE FROM budget_reservations WHERE tenant_id=$1',[tenantA]);
        await client.query('DELETE FROM worker_leases WHERE tenant_id=$1',[tenantA]);
        await client.query('DELETE FROM spend_ledger WHERE tenant_id=$1',[tenantA]);
        await client.query('DELETE FROM tasks WHERE tenant_id=$1',[tenantA]);
      });
      await withTenant(pool,{tenantId:tenantB},async client=>{
        await client.query('DELETE FROM audit_logs WHERE tenant_id=$1',[tenantB]);
        await client.query('DELETE FROM tasks WHERE tenant_id=$1',[tenantB]);
      });
      const control=await pool.connect();
      try{
        await control.query('BEGIN');
        await control.query("SELECT set_config('app.worker_control','true',true)");
        await control.query('DELETE FROM tenant_memberships WHERE user_id=ANY($1::text[])',[[ownerA,ownerB]]);
        await control.query('COMMIT');
      }catch(error){await control.query('ROLLBACK');throw error;}
      finally{control.release();}
      await withTenant(pool,{tenantId:tenantA},client=>client.query('DELETE FROM tenants WHERE id=$1',[tenantA]));
      await withTenant(pool,{tenantId:tenantB},client=>client.query('DELETE FROM tenants WHERE id=$1',[tenantB]));
      await closePostgresPool();
    }
  });
