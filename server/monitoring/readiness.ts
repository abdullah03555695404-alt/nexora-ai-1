export interface ReadinessInput {databaseReady:boolean;workerEnabled:boolean;queueDepth:number;runningTasks:number;adapters:string[];}
export interface ReadinessSnapshot {status:'ready'|'not_ready';database:'connected'|'unavailable';queue:{queued:number;running:number};agentRunner:{enabled:boolean;status:'enabled'|'disabled'};adapters:{ready:boolean;configured:string[]};}
export function buildReadinessSnapshot(input:ReadinessInput):ReadinessSnapshot {
  if(!Number.isSafeInteger(input.queueDepth)||input.queueDepth<0||!Number.isSafeInteger(input.runningTasks)||input.runningTasks<0||!Array.isArray(input.adapters))throw new Error('READINESS_INPUT_INVALID');
  const configured=[...new Set(input.adapters.filter((value):value is string=>typeof value==='string').map(value=>value.trim()).filter(Boolean))].sort();
  const adaptersReady=configured.length>0;
  const ready=input.databaseReady&&input.workerEnabled&&adaptersReady;
  return {status:ready?'ready':'not_ready',database:input.databaseReady?'connected':'unavailable',queue:{queued:input.queueDepth,running:input.runningTasks},agentRunner:{enabled:input.workerEnabled,status:input.workerEnabled?'enabled':'disabled'},adapters:{ready:adaptersReady,configured}};
}
