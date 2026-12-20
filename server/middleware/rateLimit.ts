import type {Request,RequestHandler} from 'express';

export interface RateLimitDecision {allowed:boolean;limit:number;remaining:number;resetAt:number;retryAfterMs:number;}
export interface RateLimitOptions {limit:number;windowMs:number;now?:()=>number;maxKeys?:number;}
interface WindowState {timestamps:number[];lastSeen:number;}

export function createRateLimitGuard(options:RateLimitOptions){
  const {limit,windowMs}=options;
  const maxKeys=options.maxKeys??10_000;
  const now=options.now??Date.now;
  if(!Number.isSafeInteger(limit)||limit<1||limit>100_000||
     !Number.isSafeInteger(windowMs)||windowMs<1||windowMs>86_400_000||
     !Number.isSafeInteger(maxKeys)||maxKeys<1||maxKeys>100_000)
    throw new Error('RATE_LIMIT_CONFIG_INVALID');
  const windows=new Map<string,WindowState>();
  return {
    consume(key:string):RateLimitDecision {
      if(typeof key!=='string'||!key.trim()||key.length>256)throw new Error('RATE_LIMIT_KEY_INVALID');
      const current=now();
      if(!Number.isFinite(current))throw new Error('RATE_LIMIT_CLOCK_INVALID');
      let state=windows.get(key);
      if(!state){
        if(windows.size>=maxKeys){
          for(const [existing,value] of windows){
            value.timestamps=value.timestamps.filter(timestamp=>timestamp>current-windowMs);
            if(value.timestamps.length===0)windows.delete(existing);
          }
          if(windows.size>=maxKeys){
            const oldest=windows.keys().next().value as string|undefined;
            if(oldest)windows.delete(oldest);
          }
        }
        state={timestamps:[],lastSeen:current};
        windows.set(key,state);
      }
      state.timestamps=state.timestamps.filter(timestamp=>timestamp>current-windowMs);
      state.lastSeen=current;
      if(state.timestamps.length>=limit){
        const resetAt=state.timestamps[0]+windowMs;
        return {allowed:false,limit,remaining:0,resetAt,retryAfterMs:Math.max(0,resetAt-current)};
      }
      state.timestamps.push(current);
      return {allowed:true,limit,remaining:Math.max(0,limit-state.timestamps.length),resetAt:state.timestamps[0]+windowMs,retryAfterMs:0};
    },
    clear(){windows.clear();},
    get size(){return windows.size;}
  };
}

export function createRateLimitMiddleware(
  guard:ReturnType<typeof createRateLimitGuard>,
  resolveKey:(request:Request)=>string
):RequestHandler {
  return (request,response,next)=>{
    try{
      const decision=guard.consume(resolveKey(request));
      response.setHeader('RateLimit-Limit',String(decision.limit));
      response.setHeader('RateLimit-Remaining',String(decision.remaining));
      response.setHeader('RateLimit-Reset',String(Math.ceil(decision.resetAt/1000)));
      if(!decision.allowed){
        response.setHeader('Retry-After',String(Math.max(1,Math.ceil(decision.retryAfterMs/1000))));
        response.status(429).json({error:'RATE_LIMITED',retryAfterMs:decision.retryAfterMs});
        return;
      }
      next();
    }catch(error){
      response.status(400).json({error:error instanceof Error?error.message:'RATE_LIMIT_REQUEST_INVALID'});
    }
  };
}
