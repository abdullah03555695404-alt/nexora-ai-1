export interface DailyReportPayload {
  tenantId:string;reportDate:string;subject:string;summary:string;reportUrl?:string;
}
export interface EmailReportAdapter {send(payload:DailyReportPayload):Promise<void>;}
export interface WhatsAppReportAdapter {send(payload:DailyReportPayload):Promise<void>;}

export function reportDeliveryState(){
  return {
    email:process.env.NEXORA_EMAIL_REPORTS_ENABLED==='true'?'CONFIGURED_BUT_REQUIRES_ADAPTER':'DISABLED',
    whatsapp:process.env.NEXORA_WHATSAPP_REPORTS_ENABLED==='true'?'CONFIGURED_BUT_REQUIRES_ADAPTER':'DISABLED'
  } as const;
}
export async function sendDailyReportHooks(
  payload:DailyReportPayload,
  adapters:{email?:EmailReportAdapter;whatsapp?:WhatsAppReportAdapter}
){
  const state=reportDeliveryState();
  const result:{email:string;whatsapp:string}={email:'DISABLED',whatsapp:'DISABLED'};
  if(state.email==='CONFIGURED_BUT_REQUIRES_ADAPTER'){
    if(!adapters.email)result.email='BLOCKED_NO_EMAIL_ADAPTER';
    else{await adapters.email.send(payload);result.email='SENT';}
  }
  if(state.whatsapp==='CONFIGURED_BUT_REQUIRES_ADAPTER'){
    if(!adapters.whatsapp)result.whatsapp='BLOCKED_NO_WHATSAPP_ADAPTER';
    else{await adapters.whatsapp.send(payload);result.whatsapp='SENT';}
  }
  return result;
}
