export interface ApiErrorEnvelope {error:{code:string;message:string;correlationId?:string;};}
export function apiError(status:number,code:string,message:string,correlationId?:string):{status:number;body:ApiErrorEnvelope}{
  const safeStatus=Number.isInteger(status)&&status>=400&&status<=599?status:500;
  const safeCode=/^[A-Z0-9_]{3,64}$/.test(code)?code:'INTERNAL_ERROR';
  const safeMessage=message.replace(/[\r\n\t]+/g,' ').slice(0,240);
  return {status:safeStatus,body:{error:{code:safeCode,message:safeMessage,...(correlationId?{correlationId:correlationId.slice(0,80)}:{})}}};
}
export function sendApiError(res:{status:(code:number)=>{json:(body:unknown)=>unknown}},status:number,code:string,message:string,correlationId?:string):void{
  const result=apiError(status,code,message,correlationId);res.status(result.status).json(result.body);
}
