export interface EnvironmentValidation {ok:boolean;missing:string[];invalid:string[];}
const URL_KEYS=['DATABASE_URL'] as const;
/** Validate names and syntax only; never return or log environment values. */
export function validateEnvironment(source:Record<string,string|undefined>,options:{postgresAuthEnabled?:boolean}={}):EnvironmentValidation {
  const required=options.postgresAuthEnabled?URL_KEYS:[];
  const missing=required.filter(key=>!source[key]?.trim());
  const invalid:string[]=[];
  const raw=source.DATABASE_URL?.trim();
  if(options.postgresAuthEnabled&&raw) {
    try { const u=new URL(raw); if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname)invalid.push('DATABASE_URL'); }
    catch { invalid.push('DATABASE_URL'); }
  }
  if(source.PG_POOL_MAX!==undefined&&!/^(?:[1-9]|[12]\d|30)$/.test(source.PG_POOL_MAX.trim()))invalid.push('PG_POOL_MAX');
  return {ok:missing.length===0&&invalid.length===0,missing:[...missing],invalid:[...new Set(invalid)]};
}
