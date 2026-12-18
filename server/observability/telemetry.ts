import {
  trace,SpanStatusCode,context,propagation,
  type Attributes, type Span
} from '@opentelemetry/api';
import {randomBytes} from 'node:crypto';
import type {PgPool} from '../agents/postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';

const tracer=trace.getTracer('nexora-ai','1.0.0');
export function newTraceId(){return randomBytes(16).toString('hex');}
export function injectTraceHeaders(headers:Record<string,string>={}){
  const carrier={...headers};
  propagation.inject(context.active(),carrier);
  return carrier;
}
export function withNexoraSpan<T>(
  name:string,attributes:Attributes,
  operation:(span:Span)=>Promise<T>
):Promise<T>{
  return tracer.startActiveSpan(name,{attributes},async span=>{
    try{
      const result=await operation(span);
      span.setStatus({code:SpanStatusCode.OK});
      return result;
    }catch(error){
      span.recordException(error instanceof Error?error:new Error(String(error)));
      span.setStatus({code:SpanStatusCode.ERROR});
      throw error;
    }finally{span.end();}
  });
}

export async function recordTenantProviderMetric(pool:PgPool,input:{
  tenantId:string;provider:string;model:string;capability:string;department:string;
  latencyMs:number;tokensIn:number;tokensOut:number;costMicros:number;
  outcome:'success'|'error'|'timeout'|'rate_limited';traceId?:string;
}){
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    await client.query(
      `INSERT INTO provider_usage(
        tenant_id,provider,model,capability,department,requests,tokens_in,
        tokens_out,cost_micros,latency_ms,trace_id,outcome
       ) VALUES($1,$2,$3,$4,$5,1,$6,$7,$8,$9,$10,$11)`,
      [input.tenantId,input.provider,input.model,input.capability,input.department,
       Math.max(0,input.tokensIn),Math.max(0,input.tokensOut),Math.max(0,input.costMicros),
       Math.max(0,Math.round(input.latencyMs)),input.traceId||null,input.outcome]
    );
  });
}
export async function tenantCostLatencySummary(pool:PgPool,tenantId:string){
  return withTenant(pool,{tenantId},async client=>{
    const result=await client.query(
      `SELECT provider,model,count(*)::bigint AS requests,
       sum(cost_micros)::bigint AS cost_micros,
       sum(tokens_in+tokens_out)::bigint AS tokens,
       round(avg(latency_ms))::int AS avg_latency_ms,
       percentile_cont(0.95) WITHIN GROUP(ORDER BY latency_ms) AS p95_latency_ms,
       count(*) FILTER(WHERE outcome<>'success')::bigint AS failures
       FROM provider_usage WHERE tenant_id=$1 AND measured_at>=now()-interval '24 hours'
       GROUP BY provider,model ORDER BY cost_micros DESC`,
      [tenantId]
    );
    return result.rows;
  });
}
