import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { PostgresAuthRepository, PublicAuthUser } from '../db/postgres/authRepository.ts';

export interface PostgresAuthContext { user:PublicAuthUser; tokenHash:string; role:'member'|'admin'; }
export type PostgresAuthedRequest=Request&{postgresAuth?:PostgresAuthContext|null};
export const POSTGRES_SESSION_COOKIE='nexora_session';

function readCookie(header:string|undefined,name:string):string|undefined {
  if(!header)return undefined;
  for(const part of header.split(';')) {
    const i=part.indexOf('=');
    if(i<1||part.slice(0,i).trim()!==name)continue;
    try{return decodeURIComponent(part.slice(i+1).trim());}catch{return undefined;}
  }
  return undefined;
}
function bearerOrCookie(req:Request):string|undefined {
  const h=req.headers.authorization;
  if(typeof h==='string') { const m=/^Bearer\s+([a-f0-9]{32,256})$/i.exec(h.trim()); if(m)return m[1]; }
  return readCookie(req.headers.cookie,POSTGRES_SESSION_COOKIE);
}
/** Async PostgreSQL authentication middleware. It fails closed on DB errors. */
export function attachPostgresAuth(repository:PostgresAuthRepository):RequestHandler {
  return async(req,res,next)=>{
    const authReq=req as PostgresAuthedRequest;
    const token=bearerOrCookie(req);
    if(!token){authReq.postgresAuth=null;next();return;}
    try {
      const resolved=await repository.findSession(token);
      if(!resolved){authReq.postgresAuth=null;next();return;}
      authReq.postgresAuth={user:resolved.user,tokenHash:resolved.session.token_hash,role:resolved.user.role};
      next();
    } catch {
      res.status(503).json({error:{code:'AUTH_STORAGE_UNAVAILABLE',message:'Authentication is temporarily unavailable.'}});
    }
  };
}
export const requirePostgresAuth:RequestHandler=(req,res,next)=>{
  if(!(req as PostgresAuthedRequest).postgresAuth){res.status(401).json({error:{code:'AUTH_REQUIRED',message:'Authentication required.'}});return;}
  next();
};
export const requirePostgresAdmin:RequestHandler=(req,res,next)=>{
  const auth=(req as PostgresAuthedRequest).postgresAuth;
  if(!auth){res.status(401).json({error:{code:'AUTH_REQUIRED',message:'Authentication required.'}});return;}
  if(auth.role!=='admin'){res.status(403).json({error:{code:'ADMIN_REQUIRED',message:'Administrator permission required.'}});return;}
  next();
};
