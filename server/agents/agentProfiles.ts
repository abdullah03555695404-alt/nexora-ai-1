import {ROLE_SYSTEM_PROMPTS,type AgentRole} from './agentTypes.ts';

const ROLE_BY_TASK_KIND:Record<string,AgentRole>={
  research:'researcher',
  code:'coder',
  website:'website',
  app:'app',
  qa:'tester',
  writing:'writer'
};

export function getAgentProfile(taskKind:string,assignedRole?:unknown):{role:AgentRole;systemPrompt:string}{
  let role:AgentRole;
  if(assignedRole!==undefined&&assignedRole!==null&&assignedRole!==''){
    if(typeof assignedRole!=='string'||!Object.prototype.hasOwnProperty.call(ROLE_SYSTEM_PROMPTS,assignedRole))
      throw new Error('AGENT_ROLE_INVALID');
    role=assignedRole as AgentRole;
  }else{
    role=ROLE_BY_TASK_KIND[taskKind]||'reviewer';
  }
  return {role,systemPrompt:ROLE_SYSTEM_PROMPTS[role]};
}
