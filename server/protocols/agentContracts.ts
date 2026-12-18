export type JsonPrimitive=string|number|boolean|null;
export type JsonValue=JsonPrimitive|JsonValue[]|{[key:string]:JsonValue};
export interface McpRequest {
  jsonrpc:'2.0';id:string|number;method:string;
  params?:Record<string,JsonValue>;
}
export interface McpResponse {
  jsonrpc:'2.0';id:string|number;
  result?:JsonValue;
  error?:{code:number;message:string;data?:JsonValue};
}
export interface A2AMessage {
  protocol:'nexora-a2a/1';
  messageId:string;
  tenantId:string;
  from:string;
  to:string;
  taskId:string;
  type:'task.request'|'task.accepted'|'task.progress'|'task.completed'|'task.failed'|'agent.heartbeat';
  createdAt:string;
  payload:Record<string,JsonValue>;
  signature?:string;
}
const ID=/^[A-Za-z0-9._:-]{1,128}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validateMcpRequest(value:unknown):McpRequest{
  if(!value||typeof value!=='object')throw new Error('MCP_INVALID_REQUEST');
  const x=value as Record<string,unknown>;
  if(x.jsonrpc!=='2.0'||(typeof x.id!=='string'&&typeof x.id!=='number')||
     typeof x.method!=='string'||!ID.test(x.method)||
     (x.params!==undefined&&(!x.params||typeof x.params!=='object'||Array.isArray(x.params)))){
    throw new Error('MCP_INVALID_REQUEST');
  }
  return x as unknown as McpRequest;
}
export function validateA2AMessage(value:unknown):A2AMessage{
  if(!value||typeof value!=='object')throw new Error('A2A_INVALID_MESSAGE');
  const x=value as Record<string,unknown>;
  if(x.protocol!=='nexora-a2a/1'||typeof x.messageId!=='string'||!ID.test(x.messageId)||
     typeof x.tenantId!=='string'||!UUID.test(x.tenantId)||
     typeof x.from!=='string'||!ID.test(x.from)||typeof x.to!=='string'||!ID.test(x.to)||
     typeof x.taskId!=='string'||!UUID.test(x.taskId)||
     typeof x.createdAt!=='string'||!Number.isFinite(Date.parse(x.createdAt))||
     typeof x.type!=='string'||!['task.request','task.accepted','task.progress','task.completed','task.failed','agent.heartbeat'].includes(x.type)||
     !x.payload||typeof x.payload!=='object'||Array.isArray(x.payload)){
    throw new Error('A2A_INVALID_MESSAGE');
  }
  return x as unknown as A2AMessage;
}
export interface McpTransport {
  request(request:McpRequest,signal:AbortSignal):Promise<McpResponse>;
}
export interface A2ATransport {
  send(message:A2AMessage,signal:AbortSignal):Promise<void>;
  subscribe(tenantId:string,handler:(message:A2AMessage)=>Promise<void>,signal:AbortSignal):Promise<void>;
}

export interface McpToolDefinition {
  name:string;
  description:string;
  inputSchema:{type:'object';required?:string[];properties:Record<string,unknown>};
}
export type McpToolHandler=(params:Record<string,JsonValue>)=>Promise<JsonValue>;
export function createMcpServer(tools:Record<string,{definition:McpToolDefinition;handler:McpToolHandler}>){
  return async function handle(raw:unknown):Promise<McpResponse>{
    let request:McpRequest;
    try{request=validateMcpRequest(raw);}
    catch{return {jsonrpc:'2.0',id:'invalid',error:{code:-32600,message:'Invalid Request'}};}
    try{
      if(request.method==='tools/list'){
        return {jsonrpc:'2.0',id:request.id,result:{
          tools:Object.values(tools).map(x=>x.definition) as unknown as JsonValue
        }};
      }
      if(request.method==='tools/call'){
        const name=request.params?.name;
        const args=request.params?.arguments;
        if(typeof name!=='string'||!tools[name])return {
          jsonrpc:'2.0',id:request.id,error:{code:-32601,message:'Tool not found'}
        };
        if(!args||typeof args!=='object'||Array.isArray(args))return {
          jsonrpc:'2.0',id:request.id,error:{code:-32602,message:'Tool arguments must be an object'}
        };
        const result=await tools[name].handler(args as Record<string,JsonValue>);
        return {jsonrpc:'2.0',id:request.id,result};
      }
      return {jsonrpc:'2.0',id:request.id,error:{code:-32601,message:'Method not found'}};
    }catch(error){
      return {jsonrpc:'2.0',id:request.id,error:{
        code:-32000,message:(error instanceof Error?error.message:'Tool execution failed').slice(0,300)
      }};
    }
  };
}

import {createHmac,timingSafeEqual} from 'node:crypto';
export function signA2AMessage(message:A2AMessage,secret:string):string{
  if(secret.length<32)throw new Error('A2A_SIGNING_SECRET_TOO_SHORT');
  const unsigned={...message,signature:undefined};
  return createHmac('sha256',secret).update(JSON.stringify(unsigned)).digest('hex');
}
export function verifyA2AMessage(
  raw:unknown,secret:string,expectedTenantId:string,maxClockSkewMs=5*60_000
):A2AMessage{
  const message=validateA2AMessage(raw);
  if(message.tenantId!==expectedTenantId)throw new Error('A2A_TENANT_MISMATCH');
  const age=Math.abs(Date.now()-Date.parse(message.createdAt));
  if(age>maxClockSkewMs)throw new Error('A2A_MESSAGE_EXPIRED');
  if(!message.signature||!/^[0-9a-f]{64}$/i.test(message.signature))
    throw new Error('A2A_SIGNATURE_MISSING');
  const expected=signA2AMessage(message,secret);
  const a=Buffer.from(message.signature,'hex'),b=Buffer.from(expected,'hex');
  if(a.length!==b.length||!timingSafeEqual(a,b))throw new Error('A2A_SIGNATURE_INVALID');
  return message;
}

function secureEndpoint(raw:string){
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.username||url.password)throw new Error('AGENT_ENDPOINT_MUST_BE_HTTPS');
  return url;
}
export class HttpMcpTransport implements McpTransport {
  private readonly endpoint:URL;
  constructor(endpoint:string,private readonly bearerToken:string){
    this.endpoint=secureEndpoint(endpoint);
    if(!bearerToken.trim())throw new Error('MCP_BEARER_TOKEN_REQUIRED');
  }
  async request(request:McpRequest,signal:AbortSignal):Promise<McpResponse>{
    const response=await fetch(this.endpoint,{
      method:'POST',
      headers:{'content-type':'application/json','authorization':`Bearer ${this.bearerToken}`},
      body:JSON.stringify(validateMcpRequest(request)),
      signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])
    });
    if(!response.ok)throw new Error(`MCP_HTTP_${response.status}`);
    const payload=await response.json() as McpResponse;
    if(payload.jsonrpc!=='2.0'||payload.id!==request.id)throw new Error('MCP_RESPONSE_ID_MISMATCH');
    return payload;
  }
}

export class HttpA2ATransport implements A2ATransport {
  private readonly endpoint:URL;
  constructor(
    endpoint:string,private readonly bearerToken:string,
    private readonly tenantId:string,private readonly signingSecret:string
  ){
    this.endpoint=secureEndpoint(endpoint);
    if(!bearerToken.trim()||signingSecret.length<32||!UUID.test(tenantId))
      throw new Error('A2A_TRANSPORT_CONFIGURATION_INVALID');
  }
  async send(raw:A2AMessage,signal:AbortSignal):Promise<void>{
    const message=validateA2AMessage(raw);
    if(message.tenantId!==this.tenantId)throw new Error('A2A_TENANT_MISMATCH');
    const signed={...message,signature:signA2AMessage(message,this.signingSecret)};
    const response=await fetch(new URL('/v1/a2a/messages',this.endpoint),{
      method:'POST',
      headers:{'content-type':'application/json','authorization':`Bearer ${this.bearerToken}`},
      body:JSON.stringify(signed),
      signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])
    });
    if(!response.ok)throw new Error(`A2A_SEND_HTTP_${response.status}`);
  }
  async subscribe(
    tenantId:string,handler:(message:A2AMessage)=>Promise<void>,signal:AbortSignal
  ):Promise<void>{
    if(tenantId!==this.tenantId)throw new Error('A2A_TENANT_MISMATCH');
    const url=new URL('/v1/a2a/stream',this.endpoint);
    url.searchParams.set('tenantId',tenantId);
    const response=await fetch(url,{
      headers:{authorization:`Bearer ${this.bearerToken}`,accept:'text/event-stream'},
      signal
    });
    if(!response.ok||!response.body)throw new Error(`A2A_STREAM_HTTP_${response.status}`);
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='';
    try{
      while(!signal.aborted){
        const chunk=await reader.read();
        if(chunk.done)break;
        buffer+=decoder.decode(chunk.value,{stream:true});
        const events=buffer.split('\n\n');
        buffer=events.pop()||'';
        for(const event of events){
          const data=event.split('\n').find(line=>line.startsWith('data:'))?.slice(5).trim();
          if(!data)continue;
          const message=verifyA2AMessage(JSON.parse(data),this.signingSecret,this.tenantId);
          await handler(message);
        }
      }
    }finally{await reader.cancel().catch(()=>undefined);}
  }
}
