import { randomUUID } from 'node:crypto';
import type { PgPool } from '../../agents/postgresQueue.ts';
import { withTenant, validateTenantId } from './tenant.ts';

export async function resolveTenantIdForOwner(pool:PgPool,userId:string):Promise<string>{
  const id=userId.trim();
  if(!id||id.length>256)throw new Error('INVALID_OWNER_ID');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.user_id',$1,true)",[id]);
    const result=await client.query<{tenant_id:string}>(
      'SELECT tenant_id FROM tenant_memberships WHERE user_id=$1',[id]
    );
    await client.query('COMMIT');
    if(!result.rows[0])throw new Error('TENANT_MEMBERSHIP_REQUIRED');
    return validateTenantId(result.rows[0].tenant_id);
  }catch(error){
    try{await client.query('ROLLBACK');}catch{/* retain original error */}
    throw error;
  }finally{client.release();}
}

export async function listTenantIdsForWorker(pool:PgPool):Promise<string[]>{
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.worker_control','true',true)");
    const result=await client.query<{tenant_id:string}>(
      'SELECT DISTINCT tenant_id FROM tenant_memberships ORDER BY tenant_id'
    );
    await client.query('COMMIT');
    return result.rows.map(row=>validateTenantId(row.tenant_id));
  }catch(error){
    try{await client.query('ROLLBACK');}catch{/* retain original error */}
    throw error;
  }finally{client.release();}
}

export async function provisionTenantForOwner(
  pool:PgPool,input:{userId:string;name:string;slug:string}
):Promise<string>{
  const userId=input.userId.trim();
  const name=input.name.trim();
  const slug=input.slug.trim().toLowerCase();
  if(!userId||userId.length>256||!name||name.length>160||
     !/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)){
    throw new Error('INVALID_TENANT_PROVISIONING_INPUT');
  }
  const tenantId=randomUUID();
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
    await client.query("SELECT set_config('app.user_id',$1,true)",[userId]);
    await client.query(
      'INSERT INTO tenants(id,slug,name) VALUES($1,$2,$3)',[tenantId,slug,name]
    );
    await client.query(
      "INSERT INTO tenant_memberships(user_id,tenant_id,role) VALUES($1,$2,'owner')",
      [userId,tenantId]
    );
    await client.query('COMMIT');
    return tenantId;
  }catch(error){
    try{await client.query('ROLLBACK');}catch{/* preserve original error */}
    throw error;
  }finally{client.release();}
}

export async function getTenantRoleForOwner(
  pool:PgPool,userId:string,tenantId:string
):Promise<string|null>{
  const owner=userId.trim();
  const tenant=validateTenantId(tenantId);
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.user_id',$1,true)",[owner]);
    const result=await client.query<{role:string}>(
      'SELECT role FROM tenant_memberships WHERE user_id=$1 AND tenant_id=$2',
      [owner,tenant]
    );
    await client.query('COMMIT');
    return result.rows[0]?.role||null;
  }catch(error){
    try{await client.query('ROLLBACK');}catch{/* preserve original error */}
    throw error;
  }finally{client.release();}
}
