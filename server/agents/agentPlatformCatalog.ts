export type AgentPlatformConnectionMode='api'|'mcp'|'sdk'|'github'|'manual';
export interface AgentPlatform {
  id:string;
  name:string;
  url:string;
  docsUrl:string;
  category:'app_builder'|'coding_agent'|'agent_framework'|'workflow_builder'|'agent_platform';
  capabilities:string[];
  connectionMode:AgentPlatformConnectionMode;
  status:'catalogued_not_connected';
  credentialRequired:boolean;
  notes:string;
}

/**
 * Curated official destinations for external agent platforms.
 * Listing a platform is not a live integration: activation requires a verified
 * API/MCP endpoint and tenant-owned credentials. No credentials are embedded.
 */
export const AGENT_PLATFORM_CATALOG:readonly AgentPlatform[]=[
  {id:'replit-agent',name:'Replit Agent',url:'https://replit.com/ai',docsUrl:'https://docs.replit.com/',category:'app_builder',capabilities:['website','app','coding','testing','deployment'],connectionMode:'manual',status:'catalogued_not_connected',credentialRequired:true,notes:'Use Replit workspace or supported account integrations; no generic public agent endpoint assumed.'},
  {id:'lovable',name:'Lovable',url:'https://lovable.dev/',docsUrl:'https://docs.lovable.dev/',category:'app_builder',capabilities:['website','app','ui','github-sync'],connectionMode:'github',status:'catalogued_not_connected',credentialRequired:true,notes:'GitHub handoff is the safe integration path; do not assume a public agent API.'},
  {id:'bolt',name:'Bolt.new',url:'https://bolt.new/',docsUrl:'https://support.bolt.new/',category:'app_builder',capabilities:['website','app','frontend','prototype'],connectionMode:'manual',status:'catalogued_not_connected',credentialRequired:true,notes:'Workspace/export workflow; no generic public agent endpoint assumed.'},
  {id:'v0',name:'Vercel v0',url:'https://v0.dev/',docsUrl:'https://v0.dev/docs',category:'app_builder',capabilities:['website','app','react-ui','github','vercel'],connectionMode:'github',status:'catalogued_not_connected',credentialRequired:true,notes:'GitHub/Vercel workflow; separate account authorization is required.'},
  {id:'openhands',name:'OpenHands',url:'https://www.all-hands.dev/',docsUrl:'https://docs.all-hands.dev/',category:'coding_agent',capabilities:['coding','repository','terminal','testing','browser'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Self-hosted Agent Server/API endpoint and access token required.'},
  {id:'devin',name:'Devin',url:'https://devin.ai/',docsUrl:'https://docs.devin.ai/',category:'coding_agent',capabilities:['coding','repository','testing','browser'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Use documented API and organization credentials where enabled.'},
  {id:'dify',name:'Dify',url:'https://dify.ai/',docsUrl:'https://docs.dify.ai/',category:'agent_platform',capabilities:['agents','workflows','knowledge','tools','api'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Self-hosted or cloud app API endpoint and API key required.'},
  {id:'flowise',name:'Flowise',url:'https://flowiseai.com/',docsUrl:'https://docs.flowiseai.com/',category:'agent_platform',capabilities:['agents','flows','tools','mcp','api'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Flowise server URL and API credentials required.'},
  {id:'langflow',name:'Langflow',url:'https://www.langflow.org/',docsUrl:'https://docs.langflow.org/',category:'agent_platform',capabilities:['agents','flows','components','mcp','api'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Langflow deployment URL and API token required.'},
  {id:'n8n',name:'n8n',url:'https://n8n.io/',docsUrl:'https://docs.n8n.io/',category:'workflow_builder',capabilities:['automation','agents','integrations','webhooks','mcp'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Instance URL and API key/webhook configuration required.'},
  {id:'crewai',name:'CrewAI',url:'https://www.crewai.com/',docsUrl:'https://docs.crewai.com/',category:'agent_framework',capabilities:['multi_agent','crews','flows','tools'],connectionMode:'sdk',status:'catalogued_not_connected',credentialRequired:true,notes:'Requires a deployed CrewAI service or an embedded runtime.'},
  {id:'langgraph',name:'LangGraph',url:'https://www.langchain.com/langgraph',docsUrl:'https://docs.langchain.com/oss/python/langgraph/overview',category:'agent_framework',capabilities:['multi_agent','stateful_workflows','checkpointing','api'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Connect through a deployed LangGraph server/API.'},
  {id:'autogen',name:'Microsoft AutoGen',url:'https://microsoft.github.io/autogen/',docsUrl:'https://microsoft.github.io/autogen/stable/',category:'agent_framework',capabilities:['multi_agent','conversation','tools','code_execution'],connectionMode:'sdk',status:'catalogued_not_connected',credentialRequired:true,notes:'Requires a hosted AutoGen runtime or an application adapter.'},
  {id:'google-adk',name:'Google Agent Development Kit',url:'https://google.github.io/adk-docs/',docsUrl:'https://google.github.io/adk-docs/',category:'agent_framework',capabilities:['agents','multi_agent','tools','api'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Deploy an ADK agent endpoint and configure provider credentials.'},
  {id:'openai-agents-sdk',name:'OpenAI Agents SDK',url:'https://openai.github.io/openai-agents-python/',docsUrl:'https://openai.github.io/openai-agents-python/',category:'agent_framework',capabilities:['agents','handoffs','tools','guardrails','tracing'],connectionMode:'sdk',status:'catalogued_not_connected',credentialRequired:true,notes:'Requires an application-side SDK adapter and provider credentials.'},
  {id:'composio',name:'Composio',url:'https://composio.dev/',docsUrl:'https://docs.composio.dev/',category:'agent_platform',capabilities:['tools','mcp','oauth','app_integrations'],connectionMode:'api',status:'catalogued_not_connected',credentialRequired:true,notes:'Composio account, connected app authorization and API key required.'}
] as const;

export function getAgentPlatformCatalog(){
  return {
    total:AGENT_PLATFORM_CATALOG.length,
    connected:0,
    pending:AGENT_PLATFORM_CATALOG.length,
    platforms:AGENT_PLATFORM_CATALOG.map(platform=>({...platform}))
  };
}
