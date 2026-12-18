import {randomUUID} from 'node:crypto';
import {db} from '../db/sqlite.ts';
import {getPostgresPool,closePostgresPool} from '../db/postgres/pool.ts';
import {resolveTenantIdForOwner} from '../db/postgres/tenantIdentity.ts';
import {withTenant} from '../db/postgres/tenant.ts';

function jsonValue(raw:unknown):Record<string,unknown>|null{
  if(typeof raw!=='string'||!raw.trim())return null;
  try{
    const value=JSON.parse(raw);
    return value&&typeof value==='object'&&!Array.isArray(value)?value:{legacyValue:value};
  }catch{return {legacyText:raw};}
}
function mapStatus(status:string){
  if(status==='completed')return 'succeeded';
  if(status==='dead_letter')return 'dead_letter';
  if(status==='failed')return 'failed';
  if(status==='cancelled')return 'cancelled';
  // Running SQLite leases are stale after cutover; requeue them safely.
  return 'queued';
}
function department(kind:string){
  return ({research:'research',code:'planning',image:'image',website:'website',app:'app'} as Record<string,string>)[kind]||'research';
}

/** Non-destructive, idempotent per owner. SQLite source rows are never deleted. */
export async function migrateLegacyAgentTasks(ownerId:string){
  if(!ownerId.trim())throw new Error('NEXORA_MIGRATE_OWNER_ID_REQUIRED');
  const pool=await getPostgresPool();
  const tenantId=await resolveTenantIdForOwner(pool,ownerId);
  const rows=db.prepare(
    'SELECT * FROM agent_tasks WHERE owner_id=? ORDER BY created_at ASC'
  ).all(ownerId) as any[];
  let imported=0,alreadyPresent=0;
  for(const row of rows){
    const id=randomUUID();
    const status=mapStatus(String(row.status||'queued'));
    const result=jsonValue(row.result);
    const payload=jsonValue(row.payload_json)||{};
    const createdAt=new Date(Number(row.created_at)||Date.now()).toISOString();
    const updatedAt=new Date(Number(row.updated_at)||Date.now()).toISOString();
    const inserted=await withTenant(pool,{tenantId},async client=>{
      const q=await client.query(
        `INSERT INTO tasks(
          id,tenant_id,owner_id,department,kind,title,prompt,priority,state,
          attempt,max_attempts,checkpoint,result,last_error,idempotency_key,
          created_at,updated_at
        ) VALUES(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15,$16,$17
        )
        ON CONFLICT(tenant_id,idempotency_key) DO NOTHING
        RETURNING id`,
        [id,tenantId,ownerId,department(String(row.kind)),String(row.kind),
         String(row.title||row.kind||'Legacy task'),String(row.prompt||''),
         Math.max(0,Math.min(100,Number(row.priority)||0)),status,
         Math.max(0,Number(row.attempts)||0),Math.max(1,Math.min(8,Number(row.max_attempts)||3)),
         JSON.stringify({legacyTaskId:String(row.id),legacyAssignedRole:row.assigned_role||null,payload}),
         result?JSON.stringify(result):null,String(row.error||'')||null,
         'legacy-sqlite:'+String(row.id),createdAt,updatedAt]
      );
      if(q.rowCount===1){
        await client.query(
          "INSERT INTO audit_logs(tenant_id,actor,event,entity_type,entity_id,details) VALUES($1,'system:legacy-import','legacy.agent_task_imported','task',$2,$3::jsonb)",
          [tenantId,q.rows[0].id,JSON.stringify({legacyTaskId:String(row.id),legacyStatus:String(row.status)})]
        );
      }
      return q.rowCount===1;
    });
    if(inserted)imported++;else alreadyPresent++;
  }
  return {tenantId,sourceRows:rows.length,imported,alreadyPresent,sourcePreserved:true};
}

if(process.argv[1]&&process.argv[1].endsWith('migrateLegacyAgentTasks.ts')){
  const ownerId=(process.env.NEXORA_MIGRATE_OWNER_ID||'').trim();
  migrateLegacyAgentTasks(ownerId)
    .then(result=>process.stdout.write(JSON.stringify(result)+'\n'))
    .catch(error=>{
      process.stderr.write((error instanceof Error?error.message:'Legacy import failed')+'\n');
      process.exitCode=1;
    })
    .finally(()=>closePostgresPool());
}
