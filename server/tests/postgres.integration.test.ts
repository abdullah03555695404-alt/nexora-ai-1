import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';

const testUrl=process.env.TEST_DATABASE_URL;
test('PostgreSQL 15+ migrations and tenant-scoped durable queue integration',
 {skip:!testUrl?'TEST_DATABASE_URL is not configured; requires a disposable PostgreSQL 15+ database.':false},
 async()=>{
  process.env.DATABASE_URL=testUrl!;
  process.env.PG_SSL=process.env.TEST_PG_SSL||'false';
  const [
    {getPostgresPool,closePostgresPool},
    {runPostgresMigrations},
    {provisionTenantForOwner},
    {withTenant},
    {enqueue},
    {claimTenantTask,checkpointTenantTask,completeTenantTask,failTenantTask},
    {PostgresAuthRepository,hashPassword,verifyPassword}
  ]=await Promise.all([
    import('../db/postgres/pool.ts'),
    import('../db/postgres/migrate.ts'),
    import('../db/postgres/tenantIdentity.ts'),
    import('../db/postgres/tenant.ts'),
    import('../agents/postgresQueue.ts'),
    import('../agents/tenantQueue.ts'),
    import('../db/postgres/authRepository.ts')
  ]);
  const pool=await getPostgresPool();
  const suffix=randomUUID().slice(0,8);
  const ownerId='postgres-integration-'+suffix;
  const tenantId=await provisionTenantForOwner(pool,{
    userId:ownerId,name:'PostgreSQL integration tenant',slug:'pg-test-'+suffix
  });
  const authUserId='auth-repository-'+suffix;
  const authRepo=new PostgresAuthRepository(pool,{sessionSecret:randomUUID()});
  const authConfigKey='integration-auth-'+suffix;
  const keys=[randomUUID(),randomUUID()];
  const taskIds:string[]=[];
  try{
    const {user:createdAuthUser,session:authSession}=await authRepo.createUserWithSession({
      id:authUserId,email:authUserId+'@example.test',name:'Auth Integration',
      passwordHash:hashPassword('integration-test-password')
    });
    assert.equal(createdAuthUser.id,authUserId);
    assert.equal(verifyPassword('integration-test-password',
      (await authRepo.findUserByEmail(authUserId+'@example.test'))!.password_hash),true);
    assert.equal((await authRepo.findUserById(authUserId))?.email,authUserId+'@example.test');
    assert.equal((await authRepo.findSession(authSession.token))?.user.id,authUserId);
    const promoted=await authRepo.updateUser(authUserId,{role:'admin'});
    assert.equal(promoted?.role,'admin');
    const controlClient=await pool.connect();
    try{
      await controlClient.query('BEGIN');
      await controlClient.query("SELECT set_config('app.worker_control','true',true)");
      const membership=await controlClient.query<{role:string}>(
        'SELECT role FROM tenant_memberships WHERE user_id=$1',[authUserId]);
      assert.equal(membership.rows[0]?.role,'admin','role update must pass tenant membership RLS');
      await controlClient.query('COMMIT');
    }catch(error){await controlClient.query('ROLLBACK');throw error;}
    finally{controlClient.release();}
    await authRepo.updateUser(authUserId,{role:'member',status:'disabled'});
    assert.equal(await authRepo.findSession(authSession.token),null,'disabled users must not retain valid sessions');
    await authRepo.updateUser(authUserId,{status:'active'});
    const rollbackUserId='auth-rollback-'+suffix;
    await assert.rejects(()=>authRepo.createUserWithSession({
      id:rollbackUserId,email:rollbackUserId+'@example.test',name:'Rollback Check',
      passwordHash:hashPassword('integration-test-password'),tenantSlug:'missing-tenant'
    }),/DEFAULT_TENANT_MEMBERSHIP_FAILED/);
    assert.equal(await authRepo.findUserById(rollbackUserId),null,'failed registration must roll back the user row');
    assert.equal(await authRepo.revokeSessionHash(authSession.tokenHash),true);
    assert.equal(await authRepo.findSession(authSession.token),null);
    assert.equal(await authRepo.revokeSessionHash(authSession.tokenHash),false);
    await authRepo.setAdminConfig(authConfigKey,'integration-only-value');
    assert.equal(await authRepo.getAdminConfig(authConfigKey),'integration-only-value');
    assert.equal(await authRepo.deleteAdminConfig(authConfigKey),true);
    assert.equal(await authRepo.getAdminConfig(authConfigKey),null);
    assert.equal(await authRepo.deleteUser(authUserId),true);
    assert.equal(await authRepo.findUserById(authUserId),null);
    const v=await pool.query<{version_num:number}>(
      "SELECT current_setting('server_version_num')::int AS version_num"
    );
    assert.ok(Number(v.rows[0].version_num)>=150000,'PostgreSQL 15 or newer is required');
    const first=await runPostgresMigrations();
    const second=await runPostgresMigrations();
    assert.ok(first.applied.length+first.skipped.length>=1);
    assert.ok(second.skipped.includes('001_initial_schema'));
    assert.ok(second.skipped.includes('002_multi_tenant_rls'));
    assert.ok(second.skipped.includes('005_facebook_oauth_storage'));
    assert.ok(second.skipped.includes('006_canonical_queue_running'));
    assert.ok(second.skipped.includes('007_canonical_agent_run_states'));
    assert.ok(second.skipped.includes('008_distributed_alert_throttle'));
    assert.ok(second.skipped.includes('009_auth_schema'));
    assert.ok(second.skipped.includes('010_tenant_control_plane'));
    const {claimDistributedAlertSlot}=await import('../monitoring/alerts.ts');
    const alertKey='integration-alert-'+suffix;
    const alertClaims=await Promise.all([
      claimDistributedAlertSlot(pool,alertKey,60_000),
      claimDistributedAlertSlot(pool,alertKey,60_000)
    ]);
    assert.equal(alertClaims.filter(Boolean).length,1,'only one worker may claim a shared alert slot');
    await pool.query('UPDATE ops_alert_throttle SET last_sent_at=now()-interval \'2 minutes\' WHERE alert_key=$1',[alertKey]);
    assert.equal(await claimDistributedAlertSlot(pool,alertKey,60_000),true,'alert slot becomes available after the throttle window');
    const agentStatusConstraint=await pool.query<{definition:string}>("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='company_agent_runs'::regclass AND conname='company_agent_runs_status_check'");
    assert.match(agentStatusConstraint.rows[0]?.definition||'',/succeeded.*dead_letter/);
    const legacyLeases=await pool.query<{count:string}>("SELECT count(*)::text AS count FROM tasks WHERE state='leased'");
    assert.equal(legacyLeases.rows[0]?.count,'0');
    const oauthTables=await pool.query<{name:string}>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('facebook_oauth_states','facebook_oauth_tokens')");
    assert.deepEqual(oauthTables.rows.map(row=>row.name).sort(),['facebook_oauth_states','facebook_oauth_tokens']);
    const previousEnv={FB_APP_ID:process.env.FB_APP_ID,FB_APP_SECRET:process.env.FB_APP_SECRET,
      FB_PAGE_ID:process.env.FB_PAGE_ID,FB_PAGE_ACCESS_TOKEN:process.env.FB_PAGE_ACCESS_TOKEN,
      FB_PUBLISH_MODE:process.env.FB_PUBLISH_MODE,FB_GRAPH_API_VERSION:process.env.FB_GRAPH_API_VERSION,
      FB_TOKEN_ENCRYPTION_KEY:process.env.FB_TOKEN_ENCRYPTION_KEY,PUBLIC_BASE_URL:process.env.PUBLIC_BASE_URL};
    const originalFetch=globalThis.fetch;
    try{
      process.env.FB_APP_ID='123456';
      process.env.FB_APP_SECRET='integration-only-secret';
      process.env.FB_PAGE_ID='1234567890';
      process.env.FB_TOKEN_ENCRYPTION_KEY=randomUUID().replace(/-/g,'').padEnd(64,'a').slice(0,64);
      process.env.PUBLIC_BASE_URL='https://nexora.example';
      const oauth=await import('../social/facebookOAuth.ts');
      const state=oauth.createFacebookOAuthState(ownerId);
      const responses=[
        {access_token:'short-test-token',expires_in:3600},
        {access_token:'long-test-user-token',expires_in:3600},
        {data:[{id:'1234567890',access_token:'encrypted-page-token'}]}
      ];
      globalThis.fetch=(async()=>new Response(JSON.stringify(responses.shift()??{}),{status:200,headers:{'content-type':'application/json'}})) as typeof fetch;
      const connected=await oauth.completeFacebookOAuth('one-time-test-code',state);
      assert.equal(connected.connected,true);
      assert.equal(await oauth.getStoredFacebookPageToken(),'encrypted-page-token');
      await assert.rejects(()=>oauth.completeFacebookOAuth('replayed-code',state),/FACEBOOK_OAUTH_STATE_REPLAYED/);
      const stored=await pool.query<{ciphertext:string}>("SELECT ciphertext FROM facebook_oauth_tokens WHERE token_key=$1",['page:1234567890']);
      assert.ok(stored.rows[0]?.ciphertext);
      assert.notEqual(stored.rows[0].ciphertext,'encrypted-page-token');
      const refreshResponses=[
        {access_token:'refreshed-user-token',expires_in:3600},
        {data:[{id:'1234567890',access_token:'refreshed-page-token'}]}
      ];
      globalThis.fetch=(async()=>new Response(JSON.stringify(refreshResponses.shift()??{}),{status:200,headers:{'content-type':'application/json'}})) as typeof fetch;
      const refreshed=await oauth.refreshFacebookPageToken(ownerId);
      assert.equal(refreshed.refreshed,true);
      assert.equal(await oauth.getStoredFacebookPageToken(),'refreshed-page-token');
      delete process.env.FB_PAGE_ACCESS_TOKEN;
      process.env.FB_PUBLISH_MODE='development';
      process.env.FB_GRAPH_API_VERSION='v27.0';
      const graphCalls:string[]=[];
      globalThis.fetch=(async(input:RequestInfo|URL,init?:RequestInit)=>{
        const url=String(input);graphCalls.push(url);
        if(url.includes('/debug_token?'))return new Response(JSON.stringify({data:{is_valid:true,app_id:'123456',scopes:['pages_manage_posts','pages_read_engagement','pages_show_list']}}),{status:200});
        if(url.includes('/1234567890?'))return new Response(JSON.stringify({id:'1234567890'}),{status:200});
        if(url.includes('/feed?'))return new Response(JSON.stringify({data:[]}),{status:200});
        return new Response(JSON.stringify({id:'1234567890_77'}),{status:200});
      }) as typeof fetch;
      const {createFacebookPageAdapter}=await import('../social/facebookGraphAdapter.ts');
      const receipt=await createFacebookPageAdapter().publish({id:'oauth-token-adapter-test',platform:'facebook',content:{text:'Development adapter test'}});
      assert.equal(receipt.externalPostId,'1234567890_77');
      assert.ok(graphCalls.some(url=>url.includes('refreshed-page-token')));

      await pool.query("UPDATE facebook_oauth_tokens SET expires_at=now()-interval '1 second' WHERE token_key=$1",['page:1234567890']);
      assert.equal(await oauth.getStoredFacebookPageToken(),null);
    }finally{
      globalThis.fetch=originalFetch;
      for(const [key,value] of Object.entries(previousEnv)){
        if(value===undefined)delete process.env[key];else process.env[key]=value;
      }
      await pool.query("DELETE FROM facebook_oauth_tokens WHERE user_id=$1",[ownerId]);
    await pool.query("DELETE FROM ops_alert_throttle WHERE alert_key=$1",['integration-alert-'+suffix]);
      await pool.query("DELETE FROM facebook_oauth_states WHERE user_id=$1",[ownerId]);
    }


    const a=await enqueue(pool,{
      tenantId,ownerId,department:'research',kind:'integration-success',
      title:'queue success test',prompt:'safe test payload',priority:10,
      maxAttempts:3,idempotencyKey:keys[0]
    });
    const duplicate=await enqueue(pool,{
      tenantId,ownerId,department:'research',kind:'integration-success',
      title:'duplicate',prompt:'duplicate',idempotencyKey:keys[0]
    });
    assert.equal(a.id,duplicate.id,'tenant idempotency key must not create duplicate task');
    taskIds.push(String(a.id));
    const claimed=await claimTenantTask(pool,tenantId,'integration-worker-success',30);
    assert.ok(claimed);assert.equal(claimed!.id,a.id);assert.equal(claimed!.state,'running');
    await checkpointTenantTask(pool,tenantId,a.id,'integration-worker-success',{
      phase:'integration-checkpoint',cursor:1
    });
    await completeTenantTask(pool,tenantId,a.id,'integration-worker-success',{ok:true});
    const done=await withTenant(pool,{tenantId},client=>
      client.query<{state:string;checkpoint:Record<string,unknown>}>(
        'SELECT state,checkpoint FROM tasks WHERE tenant_id=$1 AND id=$2',[tenantId,a.id]
      )
    );
    assert.equal(done.rows[0].state,'succeeded');
    assert.equal(done.rows[0].checkpoint.phase,'integration-checkpoint');

    const b=await enqueue(pool,{
      tenantId,ownerId,department:'qa',kind:'integration-dead-letter',
      title:'queue DLQ test',prompt:'safe test payload',maxAttempts:1,idempotencyKey:keys[1]
    });
    taskIds.push(String(b.id));
    const claimedFail=await claimTenantTask(pool,tenantId,'integration-worker-fail',30);
    assert.ok(claimedFail);assert.equal(claimedFail!.id,b.id);
    await failTenantTask(pool,tenantId,claimedFail!,'integration-worker-fail',
      'intentional integration-test failure');
    const dlq=await withTenant(pool,{tenantId},client=>
      client.query<{state:string}>('SELECT state FROM tasks WHERE tenant_id=$1 AND id=$2',[tenantId,b.id])
    );
    assert.equal(dlq.rows[0].state,'dead_letter');
    const dlqRow=await withTenant(pool,{tenantId},client=>
      client.query<{task_id:string}>(
        'SELECT task_id FROM dead_letter_queue WHERE tenant_id=$1 AND task_id=$2',[tenantId,b.id]
      )
    );
    assert.equal(dlqRow.rows.length,1);
  }finally{
    await withTenant(pool,{tenantId},async client=>{
      if(taskIds.length){
        await client.query('DELETE FROM dead_letter_queue WHERE tenant_id=$1 AND task_id=ANY($2::uuid[])',[tenantId,taskIds]);
        await client.query('DELETE FROM tasks WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenantId,taskIds]);
      }
      await client.query('DELETE FROM audit_logs WHERE tenant_id=$1',[tenantId]);
    });
    const control=await pool.connect();
    try{
      await control.query('BEGIN');
      await control.query("SELECT set_config('app.worker_control','true',true)");
      await control.query('DELETE FROM tenant_memberships WHERE user_id=$1',[ownerId]);
      await control.query('COMMIT');
    }catch(error){await control.query('ROLLBACK');throw error;}
    finally{control.release();}
    await withTenant(pool,{tenantId},client=>client.query('DELETE FROM tenants WHERE id=$1',[tenantId]));
    await authRepo.deleteUser(authUserId).catch(()=>false);
    await authRepo.deleteAdminConfig(authConfigKey).catch(()=>false);
    await closePostgresPool();
  }
 });
