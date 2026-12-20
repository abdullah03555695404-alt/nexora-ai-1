export type AuditActorType='user'|'agent'|'worker'|'system';
export interface AuditRecord {timestamp:string;event:string;actorType:AuditActorType;entityType:string;entityId:string;details:unknown;}
const SENSITIVE_KEY=/(?:token|secret|password|authorization|api.?key|email|phone|address|(^|_)ip($|_)|user.?id|account.?id|cookie|session)/i;
const EMAIL=/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER=/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const PHONE=/(?<![A-Za-z])\+?\d[\d ()-]{7,}\d/g;

export function redactAuditData(value:unknown,depth=0,seen=new WeakSet<object>()):unknown {
  if(depth>5)return '[TRUNCATED]';
  if(typeof value==='string')return value.replace(BEARER,'Bearer [REDACTED]').replace(EMAIL,'[REDACTED_EMAIL]').replace(PHONE,'[REDACTED_PHONE]').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,2000);
  if(value===null||typeof value==='number'||typeof value==='boolean')return value;
  if(Array.isArray(value))return value.slice(0,50).map(item=>redactAuditData(item,depth+1,seen));
  if(typeof value==='object'){
    if(seen.has(value))return '[CIRCULAR]';
    seen.add(value);
    const output:Record<string,unknown>={};
    for(const [key,item] of Object.entries(value as Record<string,unknown>).slice(0,100))
      output[key]=SENSITIVE_KEY.test(key)?'[REDACTED]':redactAuditData(item,depth+1,seen);
    seen.delete(value);
    return output;
  }
  return String(value).slice(0,200);
}

export function createAuditRecord(input:{
  event:string;actorType:AuditActorType;entityType:string;entityId:string;details:unknown;now?:number;
}):AuditRecord {
  if(typeof input.event!=='string'||!/^[a-z][a-z0-9_.:-]{2,100}$/.test(input.event))throw new Error('AUDIT_EVENT_INVALID');
  if(!['user','agent','worker','system'].includes(input.actorType))throw new Error('AUDIT_ACTOR_INVALID');
  if(typeof input.entityType!=='string'||!/^[a-z][a-z0-9_-]{1,60}$/.test(input.entityType))throw new Error('AUDIT_ENTITY_INVALID');
  if(typeof input.entityId!=='string'||!input.entityId.trim()||input.entityId.length>128)throw new Error('AUDIT_ENTITY_ID_INVALID');
  const now=input.now??Date.now();
  if(!Number.isFinite(now))throw new Error('AUDIT_TIMESTAMP_INVALID');
  return {timestamp:new Date(now).toISOString(),event:input.event,actorType:input.actorType,
    entityType:input.entityType,entityId:input.entityId,details:redactAuditData(input.details)};
}

export function writeAuditRecord(record:AuditRecord):void {
  process.stdout.write(JSON.stringify({level:'audit',...record})+'\n');
}
