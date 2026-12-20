import crypto from 'node:crypto';
import type {Request,RequestHandler} from 'express';

export interface RateLimitDecision {allowed:boolean;limit:number;remaining:number;resetAt:number;retryAfterMs:number;}
export interface RateLimitOptions {limit:number;windowMs:number;now?:()=>number;maxKeys?:number;}
interface WindowState {timestamps:number[];lastSeen:number;}
function timestampMs(value:Date|string):number {
  return value instanceof Date?value.getTime():new Date(value).getTime();
}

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
    limit,windowMs,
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
  let cleanupCounter=0;
  return async(request,response,next)=>{
    try{
      const key=resolveKey(request);
      if(typeof key!=='string'||!key.trim()||key.length>256)
        throw new Error('RATE_LIMIT_KEY_INVALID');

      if((process.env.DATABASE_URL||'').trim()){
        try{
          const keyHash=crypto.createHash('sha256').update(key).digest('hex');
          const {getPostgresPool}=await import('../db/postgres/pool.ts');
          const pool=await getPostgresPool();
          const result=await pool.query<{requests:number|string;window_started_at:Date|string}>(
            `INSERT INTO api_rate_limits(key_hash,window_started_at,requests,updated_at)
             VALUES($1,now(),1,now())
             ON CONFLICT(key_hash) DO UPDATE SET
               window_started_at=CASE
                 WHEN api_rate_limits.window_started_at<=now()-($3 * interval '1 millisecond')
                 THEN now() ELSE api_rate_limits.window_started_at END,
               requests=CASE
                 WHEN api_rate_limits.window_started_at<=now()-($3 * interval '1 millisecond')
                 THEN 1 ELSE api_rate_limits.requests+1 END,
               updated_at=now()
             WHERE api_rate_limits.window_started_at<=now()-($3 * interval '1 millisecond')
                OR api_rate_limits.requests<$2
             RETURNING requests,window_started_at`,
            [keyHash,guard.limit,guard.windowMs]
          );
          let requests:number,windowStartedAt:number;
          if(result.rowCount===1&&result.rows[0]){
            requests=Number(result.rows[0].requests);
            windowStartedAt=timestampMs(result.rows[0].window_started_at);
          }else{
            const current=await pool.query<{requests:number|string;window_started_at:Date|string}>(
              'SELECT requests,window_started_at FROM api_rate_limits WHERE key_hash=$1',[keyHash]
            );
            if(!current.rows[0])throw new Error('RATE_LIMIT_COUNTER_UNAVAILABLE');
            requests=Number(current.rows[0].requests);
            windowStartedAt=timestampMs(current.rows[0].window_started_at);
          }
          const resetAt=windowStartedAt+guard.windowMs;
          const allowed=result.rowCount===1;
          const remaining=allowed?Math.max(0,guard.limit-requests):0;
          const retryAfterMs=allowed?0:Math.max(0,resetAt-Date.now());
          response.setHeader('RateLimit-Limit',String(guard.limit));
          response.setHeader('RateLimit-Remaining',String(remaining));
          response.setHeader('RateLimit-Reset',String(Math.ceil(resetAt/1000)));
          if(!allowed){
            response.setHeader('Retry-After',String(Math.max(1,Math.ceil(retryAfterMs/1000))));
            response.status(429).json({error:'RATE_LIMITED',retryAfterMs});
            return;
          }
          if(++cleanupCounter%1000===0){
            void pool.query("DELETE FROM api_rate_limits WHERE updated_at<now()-interval '1 day'").catch(()=>undefined);
          }
          next();
          return;
        }catch{
          response.status(503).json({error:'RATE_LIMIT_PROTECTION_UNAVAILABLE'});
          return;
        }
      }

      const decision=guard.consume(key);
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
