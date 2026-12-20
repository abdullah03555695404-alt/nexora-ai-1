import {randomUUID} from 'node:crypto';

export interface TaskSubmission {goal:string;idempotencyKey:string;}
const KEY=/^[A-Za-z0-9:_-]{8,200}$/;
export function parseTaskSubmission(body:unknown):TaskSubmission {
  if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('TASK_PROMPT_INVALID');
  const value=body as Record<string,unknown>;
  const goal=typeof value.prompt==='string'?value.prompt.trim():'';
  if(!goal||goal.length>20000)throw new Error('TASK_PROMPT_INVALID');
  const supplied=value.idempotencyKey;
  const idempotencyKey=supplied===undefined||supplied===null||supplied===''?randomUUID():supplied;
  if(typeof idempotencyKey!=='string'||!KEY.test(idempotencyKey))throw new Error('TASK_IDEMPOTENCY_KEY_INVALID');
  return {goal,idempotencyKey};
}
export function mapTaskApiError(error:unknown):{status:number;code:string} {
  const message=error instanceof Error?error.message:'';
  if(message==='TENANT_MEMBERSHIP_REQUIRED')return {status:403,code:message};
  if(message==='TASK_PROMPT_INVALID'||message==='TASK_IDEMPOTENCY_KEY_INVALID')return {status:400,code:message};
  if(/NOT_CONFIGURED|API_KEY|DATABASE_URL|PostgreSQL|ECONN|ETIMEDOUT/i.test(message))
    return {status:503,code:'TASK_SERVICE_UNAVAILABLE'};
  if(/ORCHESTRATOR_PLAN|PROVIDER_HTTP|EMPTY_RESPONSE/i.test(message))
    return {status:502,code:'TASK_ORCHESTRATION_FAILED'};
  return {status:400,code:'TASK_REQUEST_FAILED'};
}
