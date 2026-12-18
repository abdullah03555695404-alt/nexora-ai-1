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
     typeof x.taskId!=='string'||!ID.test(x.taskId)||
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
