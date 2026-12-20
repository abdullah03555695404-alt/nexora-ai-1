import {ROLE_SYSTEM_PROMPTS,type AgentRole} from './agentTypes.ts';

const ROLE_BY_TASK_KIND:Record<string,AgentRole>={
  research:'researcher',
  code:'coder',
  website:'website',
  app:'app',
  qa:'tester',
  writing:'writer'
};

export function getAgentProfile(taskKind:string):{role:AgentRole;systemPrompt:string}{
  const role=ROLE_BY_TASK_KIND[taskKind]||'reviewer';
  return {role,systemPrompt:ROLE_SYSTEM_PROMPTS[role]};
}
