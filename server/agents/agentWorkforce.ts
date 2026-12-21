import {ROLE_SYSTEM_PROMPTS,type AgentRole} from './agentTypes.ts';

export interface NexoraEmployee {
  id:string;
  role:AgentRole;
  title:string;
  department:string;
  responsibilities:string[];
  systemPrompt:string;
  employmentStatus:'configured';
  runtimeStatus:'not_started';
}

const definitions:Array<Omit<NexoraEmployee,'systemPrompt'|'employmentStatus'|'runtimeStatus'>>=[
  {id:'employee-planner',role:'planner',title:'Planning Manager',department:'Management',responsibilities:['Break goals into ordered tasks','Set dependencies and acceptance criteria','Track delivery risks']},
  {id:'employee-researcher',role:'researcher',title:'Research Analyst',department:'Research',responsibilities:['Research supplied topics','Separate facts from assumptions','Provide source-backed findings']},
  {id:'employee-coder',role:'coder',title:'Software Engineer',department:'Engineering',responsibilities:['Implement approved code changes','Follow repository conventions','Protect secrets and user data']},
  {id:'employee-tester',role:'tester',title:'QA Engineer',department:'Quality Assurance',responsibilities:['Write and run tests when tools permit','Report PASS, FAIL, BLOCKED or NOT RUN','Reproduce defects']},
  {id:'employee-reviewer',role:'reviewer',title:'Security and Code Reviewer',department:'Quality Assurance',responsibilities:['Review security and reliability','Check privacy and cost risks','Challenge unsupported completion claims']},
  {id:'employee-image',role:'image',title:'Visual Design Specialist',department:'Creative Studio',responsibilities:['Prepare image briefs','Specify visual style and composition','Never claim an image rendered unless verified']},
  {id:'employee-website',role:'website',title:'Website Builder',department:'Product Studio',responsibilities:['Plan responsive websites','Define pages and accessibility','Coordinate implementation and testing']},
  {id:'employee-app',role:'app',title:'Application Architect',department:'Product Studio',responsibilities:['Design app architecture and APIs','Define data and security models','Prepare implementation and test plans']},
  {id:'employee-writer',role:'writer',title:'Content Writer',department:'Content',responsibilities:['Write clear structured content','Preserve source meaning','Never fabricate facts or citations']}
];

export const NEXORA_EMPLOYEES:readonly NexoraEmployee[]=definitions.map(employee=>({
  ...employee,systemPrompt:ROLE_SYSTEM_PROMPTS[employee.role],
  employmentStatus:'configured',runtimeStatus:'not_started'
}));

export function getNexoraWorkforce(){
  return {
    total:NEXORA_EMPLOYEES.length,
    configured:NEXORA_EMPLOYEES.length,
    running:0,
    note:'Employee roles are configured in code; live execution requires an available provider and worker runtime.',
    employees:NEXORA_EMPLOYEES
  };
}
