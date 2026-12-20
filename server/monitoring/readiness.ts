export interface ReadinessInput {
  databaseReady:boolean;
  workerEnabled:boolean;
  workerHeartbeatHealthy:boolean;
  activeWorkers?:number;
  queueDepth:number;
  runningTasks:number;
  adapters:string[];
}
export interface ReadinessSnapshot {
  status:'ready'|'not_ready';
  database:'connected'|'unavailable';
  queue:{queued:number;running:number};
  agentRunner:{enabled:boolean;status:'healthy'|'stale'|'disabled';activeWorkers:number};
  adapters:{ready:boolean;configured:string[]};
}
export function buildReadinessSnapshot(input:ReadinessInput):ReadinessSnapshot {
  const activeWorkers=input.activeWorkers??(input.workerHeartbeatHealthy?1:0);
  if(!Number.isSafeInteger(input.queueDepth)||input.queueDepth<0||
    !Number.isSafeInteger(input.runningTasks)||input.runningTasks<0||
    !Number.isSafeInteger(activeWorkers)||activeWorkers<0||
    !Array.isArray(input.adapters))throw new Error('READINESS_INPUT_INVALID');
  const configured=[...new Set(input.adapters.filter((value):value is string=>typeof value==='string').map(value=>value.trim()).filter(Boolean))].sort();
  const adaptersReady=configured.length>0;
  const workerHealthy=input.workerEnabled&&input.workerHeartbeatHealthy&&activeWorkers>0;
  const ready=input.databaseReady&&workerHealthy&&adaptersReady;
  return {
    status:ready?'ready':'not_ready',
    database:input.databaseReady?'connected':'unavailable',
    queue:{queued:input.queueDepth,running:input.runningTasks},
    agentRunner:{
      enabled:input.workerEnabled,
      status:!input.workerEnabled?'disabled':workerHealthy?'healthy':'stale',
      activeWorkers
    },
    adapters:{ready:adaptersReady,configured}
  };
}
