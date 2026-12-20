const MAX_RETRY_DELAY_MS=6*60*60_000;
const MAX_ERROR_LENGTH=2000;

export function calculateRetryDelayMs(attempt:number,jitterMs=0):number {
  if(!Number.isSafeInteger(attempt)||attempt<1||!Number.isSafeInteger(jitterMs)||jitterMs<0||jitterMs>999)
    throw new Error('QUEUE_RETRY_INPUT_INVALID');
  const exponential=Math.min(MAX_RETRY_DELAY_MS,1000*2**Math.min(attempt-1,20));
  return Math.min(MAX_RETRY_DELAY_MS,exponential+jitterMs);
}

export function shouldDeadLetter(attempt:number,maxAttempts:number):boolean {
  if(!Number.isSafeInteger(attempt)||attempt<1||!Number.isSafeInteger(maxAttempts)||maxAttempts<1)
    throw new Error('QUEUE_RETRY_INPUT_INVALID');
  return attempt>=maxAttempts;
}

export function sanitizeQueueError(value:unknown):string {
  const raw=value instanceof Error?value.message:typeof value==='string'?value:'Task execution failed.';
  return raw
    .replace(/\b(?:token|access_token|refresh_token|password|client_secret|authorization)\b\s*[:=]\s*[^\s,;]+/gi,'[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi,'Bearer [REDACTED]')
    .replace(/[\u0000-\u001f\u007f]/g,' ')
    .trim()
    .slice(0,MAX_ERROR_LENGTH)||'Task execution failed.';
}
