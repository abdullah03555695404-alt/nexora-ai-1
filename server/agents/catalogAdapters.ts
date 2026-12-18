import type {ToolCandidate} from './contracts.ts';
import type {SeniorCatalog,SeniorBenchmark} from './seniorAgentRecruiter.ts';
import type {ToolCatalog} from './toolRecruiter.ts';

export interface CatalogAdapterConfig {
  baseUrl:string;apiKey:string;allowedHost:string;
}
function validateConfig(config:CatalogAdapterConfig){
  const url=new URL(config.baseUrl);
  if(url.protocol!=='https:'||url.hostname!==config.allowedHost.toLowerCase()||
     !config.apiKey.trim())throw new Error('CATALOG_ADAPTER_CONFIGURATION_INVALID');
  return url;
}
export class HttpCatalogAdapter implements SeniorCatalog,ToolCatalog {
  private readonly base:URL;
  constructor(private readonly config:CatalogAdapterConfig){
    this.base=validateConfig(config);
  }
  private async request<T>(path:string,body:Record<string,unknown>):Promise<T>{
    const url=new URL(path.replace(/^\//,''),this.base);
    if(url.origin!==this.base.origin)throw new Error('CATALOG_ORIGIN_MISMATCH');
    const response=await fetch(url,{
      method:'POST',
      headers:{'content-type':'application/json','authorization':`Bearer ${this.config.apiKey}`},
      body:JSON.stringify(body),
      signal:AbortSignal.timeout(15000)
    });
    if(!response.ok)throw new Error(`CATALOG_HTTP_${response.status}`);
    return await response.json() as T;
  }
  async discover(limit:number){
    const result=await this.request<{candidates:ToolCandidate[]}>('/v1/catalog/discover',{limit:Math.max(0,Math.min(100,limit))});
    return Array.isArray(result.candidates)?result.candidates:[];
  }
  async verify(candidate:ToolCandidate){
    return this.request<{verified:boolean;reason?:string}>('/v1/catalog/verify',{candidate});
  }
  async benchmark(candidate:ToolCandidate){
    return this.request<SeniorBenchmark>('/v1/catalog/benchmark',{candidate});
  }
  async quota(candidate:ToolCandidate){
    return this.request<{remaining:number;limit:number}>('/v1/catalog/quota',{candidate});
  }
  async sandboxTest(candidate:ToolCandidate){
    return this.request<{passed:boolean;reason?:string}>('/v1/catalog/sandbox-test',{candidate});
  }
}

/** Safe fallback: discover nothing, never invent candidates or activate providers. */
export const emptyCatalogAdapter:SeniorCatalog&ToolCatalog={
  async discover(){return [];},
  async verify(){return {verified:false,reason:'CATALOG_NOT_CONFIGURED'};},
  async benchmark(){return {samples:0,p50LatencyMs:0,p95LatencyMs:0,qualityScore:0,uptimeRatio:0,failureRate:1,costPerSuccessMicros:0,testPassed:false,securityPassed:false,reason:'CATALOG_NOT_CONFIGURED'};},
  async quota(){return {remaining:0,limit:0};},
  async sandboxTest(){return {passed:false,reason:'CATALOG_NOT_CONFIGURED'};}
};

export function catalogAdapterFromEnvironment():SeniorCatalog&ToolCatalog{
  const baseUrl=(process.env.NEXORA_CATALOG_URL||'').trim();
  const apiKey=(process.env.NEXORA_CATALOG_API_KEY||'').trim();
  const allowedHost=(process.env.NEXORA_CATALOG_ALLOWED_HOST||'').trim();
  if(!baseUrl||!apiKey||!allowedHost)return emptyCatalogAdapter;
  try{return new HttpCatalogAdapter({baseUrl,apiKey,allowedHost});}
  catch{return emptyCatalogAdapter;}
}
