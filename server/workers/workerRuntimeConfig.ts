export interface WorkerRuntimeConfig {
  workerId:string;
  concurrency:number;
  pollMs:number;
  leaseSeconds:number;
  heartbeatMs:number;
}

function boundedInteger(value:string|undefined,fallback:number,min:number,max:number,name:string):number {
  if(value===undefined||value==='')return fallback;
  if(!/^\\d+$/.test(value))throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  const parsed=Number(value);
  if(!Number.isSafeInteger(parsed)||parsed<min||parsed>max)
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return parsed;
}

export function parseWorkerRuntimeConfig(env:Record<string,string|undefined>):WorkerRuntimeConfig {
  const workerId=(env.NEXORA_WORKER_ID||'nexora-worker').trim();
  if(!workerId||workerId.length>128)throw new Error('NEXORA_WORKER_ID must contain 1 to 128 characters.');
  const concurrency=boundedInteger(env.NEXORA_WORKER_CONCURRENCY,2,1,16,'NEXORA_WORKER_CONCURRENCY');
  const pollMs=boundedInteger(env.NEXORA_WORKER_POLL_MS,2000,250,60000,'NEXORA_WORKER_POLL_MS');
  const leaseSeconds=boundedInteger(env.NEXORA_WORKER_LEASE_SECONDS,120,15,600,'NEXORA_WORKER_LEASE_SECONDS');
  const heartbeatMs=boundedInteger(env.NEXORA_WORKER_HEARTBEAT_MS,30000,250,60000,'NEXORA_WORKER_HEARTBEAT_MS');
  if(heartbeatMs>=leaseSeconds*1000)throw new Error('HEARTBEAT_MUST_BE_SHORTER_THAN_LEASE.');
  return {workerId,concurrency,pollMs,leaseSeconds,heartbeatMs};
}
