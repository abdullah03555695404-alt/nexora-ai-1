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
  {id:'employee-data-analyst',role:'data_analyst',title:'Data Analyst',department:'Data',responsibilities:['Validate datasets and schemas','Analyze metrics and trends','Explain methods and uncertainty']},
  {id:'employee-devops',role:'devops',title:'DevOps and Reliability Engineer',department:'Infrastructure',responsibilities:['Maintain CI and deployment health','Monitor runtime reliability','Prepare safe rollback plans']},
  {id:'employee-database',role:'database',title:'Database Engineer',department:'Data Engineering',responsibilities:['Design schemas and indexes','Review reversible migrations','Protect backups and tenant isolation']},
  {id:'employee-security',role:'security',title:'Application Security Engineer',department:'Security',responsibilities:['Threat-model application changes','Audit auth and secret handling','Review dependencies and input validation']},
  {id:'employee-product-manager',role:'product_manager',title:'Product Manager',department:'Product',responsibilities:['Convert goals into requirements','Set priorities and acceptance criteria','Track dependencies and outcomes']},
  {id:'employee-ux-designer',role:'ux_designer',title:'UI and UX Designer',department:'Design',responsibilities:['Design mobile-first user journeys','Ensure accessibility and RTL/LTR support','Specify interaction and error states']},
  {id:'employee-integrator',role:'integrator',title:'API Integration Engineer',department:'Integrations',responsibilities:['Implement documented API adapters','Apply secure auth and retry policies','Verify external handshakes before activation']},
  {id:'employee-documentation',role:'documentation',title:'Technical Documentation Engineer',department:'Documentation',responsibilities:['Maintain API and architecture docs','Write operational runbooks','Keep docs aligned with verified behavior']},
  {id:'employee-support',role:'support',title:'Customer Support Specialist',department:'Customer Operations',responsibilities:['Triage and reproduce user issues','Prepare safe troubleshooting steps','Protect customer and account data']},
  {id:'employee-cost-controller',role:'cost_controller',title:'AI Cost and Quota Controller',department:'Finance Operations',responsibilities:['Track model usage and quotas','Enforce free-first cost safeguards','Flag paid usage before authorization']},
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
    newlyAdded:10,
    existing:9,
    note:'Employee roles are configured in code; live execution requires an available provider and worker runtime.',
    employees:NEXORA_EMPLOYEES
  };
}
