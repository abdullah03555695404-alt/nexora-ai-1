import type {PgPool} from '../agents/postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';
import {verifyA2AMessage,type A2AMessage} from './agentContracts.ts';

export async function acceptA2AMessage(
  pool:PgPool,raw:unknown,input:{tenantId:string;signingSecret:string}
):Promise<{accepted:boolean;message:A2AMessage}>{
  const message=verifyA2AMessage(raw,input.signingSecret,input.tenantId);
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const result=await client.query(
      `INSERT INTO a2a_inbox(
        tenant_id,message_id,sender,recipient,task_id,message_type,payload,signature
       ) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
       ON CONFLICT(tenant_id,message_id) DO NOTHING
       RETURNING id`,
      [input.tenantId,message.messageId,message.from,message.to,
       message.taskId,message.type,JSON.stringify(message.payload),message.signature]
    );
    if(result.rowCount!==1)throw new Error('A2A_REPLAY_OR_DUPLICATE_MESSAGE');
    return {accepted:true,message};
  });
}
export async function markA2AMessageProcessed(
  pool:PgPool,tenantId:string,messageId:string
){
  return withTenant(pool,{tenantId},async client=>{
    const result=await client.query(
      "UPDATE a2a_inbox SET status='processed' WHERE tenant_id=$1 AND message_id=$2 AND status='received' RETURNING id",
      [tenantId,messageId]
    );
    if(result.rowCount!==1)throw new Error('A2A_MESSAGE_NOT_RECEIVED');
  });
}
