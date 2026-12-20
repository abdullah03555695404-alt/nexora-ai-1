export type AgentControlStatus='running'|'paused'|'stopped';
export interface AgentControl {
  readonly status:AgentControlStatus;
  pause():void;
  resume():void;
  stop():void;
  waitUntilResumed(signal?:AbortSignal):Promise<boolean>;
}
export function createAgentControl():AgentControl {
  let status:AgentControlStatus='running';
  const waiters=new Set<(continueWork:boolean)=>void>();
  const settle=(continueWork:boolean)=>{
    for(const resolve of [...waiters])resolve(continueWork);
    waiters.clear();
  };
  return {
    get status(){return status;},
    pause(){if(status==='running')status='paused';},
    resume(){if(status==='paused'){status='running';settle(true);}},
    stop(){if(status!=='stopped'){status='stopped';settle(false);}},
    waitUntilResumed(signal?:AbortSignal):Promise<boolean>{
      if(status==='running')return Promise.resolve(!signal?.aborted);
      if(status==='stopped'||signal?.aborted)return Promise.resolve(false);
      return new Promise(resolve=>{
        let settled=false;
        const finish=(value:boolean)=>{
          if(settled)return;
          settled=true;waiters.delete(finish);signal?.removeEventListener('abort',onAbort);resolve(value);
        };
        const onAbort=()=>finish(false);
        waiters.add(finish);
        signal?.addEventListener('abort',onAbort,{once:true});
        if(status==='running')finish(true);
        else if(status==='stopped')finish(false);
      });
    }
  };
}
