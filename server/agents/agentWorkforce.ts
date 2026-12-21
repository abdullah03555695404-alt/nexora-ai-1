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
  {id:'employee-writer',role:'writer',title:'Content Writer',department:'Content',responsibilities:['Write clear structured content','Preserve source meaning','Never fabricate facts or citations']},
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
  {id:'employee-cloud-architect',role:'cloud_architect',title:'Cloud Architect',department:'Cloud Infrastructure',responsibilities:["Design secure cloud topology","Plan resilience and disaster recovery","Control infrastructure costs"]},
  {id:'employee-frontend',role:'frontend',title:'Frontend Engineer',department:'Frontend Engineering',responsibilities:["Build responsive UI components","Maintain typed frontend contracts","Support RTL and accessibility"]},
  {id:'employee-backend',role:'backend',title:'Backend Engineer',department:'Backend Engineering',responsibilities:["Build secure API services","Enforce validation and tenant isolation","Maintain structured error handling"]},
  {id:'employee-mobile',role:'mobile',title:'Mobile Application Engineer',department:'Mobile Engineering',responsibilities:["Optimize mobile-first flows","Define offline and device states","Test responsive behavior"]},
  {id:'employee-performance',role:'performance',title:'Performance Engineer',department:'Performance',responsibilities:["Measure application latency","Optimize verified bottlenecks","Prevent performance regressions"]},
  {id:'employee-accessibility',role:'accessibility',title:'Accessibility Specialist',department:'Accessibility',responsibilities:["Audit keyboard navigation","Review semantic markup and contrast","Validate assistive technology support"]},
  {id:'employee-localization',role:'localization',title:'Localization Specialist',department:'Localization',responsibilities:["Manage translation resources","Validate Urdu and Arabic RTL","Review locale formatting"]},
  {id:'employee-seo',role:'seo',title:'SEO Specialist',department:'Growth',responsibilities:["Improve technical metadata","Review crawlability and structured data","Measure organic discovery"]},
  {id:'employee-marketing',role:'marketing',title:'Marketing Strategist',department:'Marketing',responsibilities:["Plan ethical campaigns","Research target audiences","Measure campaign outcomes"]},
  {id:'employee-sales',role:'sales',title:'Sales Operations Specialist',department:'Sales',responsibilities:["Prepare accurate product proposals","Qualify leads ethically","Maintain follow-up workflows"]},
  {id:'employee-finance',role:'finance',title:'Finance Analyst',department:'Finance',responsibilities:["Prepare budgets and cost models","Analyze supplied financial records","Flag unapproved spending"]},
  {id:'employee-compliance',role:'compliance',title:'Compliance Analyst',department:'Governance',responsibilities:["Map policies to product controls","Maintain audit evidence","Flag legal review requirements"]},
  {id:'employee-privacy',role:'privacy',title:'Privacy Engineer',department:'Privacy',responsibilities:["Minimize personal data collection","Review retention and consent","Enforce data access boundaries"]},
  {id:'employee-qa-automation',role:'qa_automation',title:'QA Automation Engineer',department:'Quality Engineering',responsibilities:["Build regression automation","Maintain reliable test fixtures","Report flaky tests separately"]},
  {id:'employee-release-manager',role:'release_manager',title:'Release Manager',department:'Release Engineering',responsibilities:["Coordinate release readiness","Maintain rollback criteria","Prepare accurate release notes"]},
  {id:'employee-incident-manager',role:'incident_manager',title:'Incident Response Manager',department:'Reliability',responsibilities:["Triage service incidents","Coordinate safe mitigation","Write evidence-based postmortems"]},
  {id:'employee-workflow-automation',role:'workflow_automation',title:'Workflow Automation Engineer',department:'Automation',responsibilities:["Design idempotent workflows","Configure safe retries and queues","Maintain human approval gates"]},
  {id:'employee-ai-evaluator',role:'ai_evaluator',title:'AI Evaluation Engineer',department:'AI Quality',responsibilities:["Build reproducible evaluation sets","Score model quality and safety","Track latency and cost"]},
  {id:'employee-integration-tester',role:'integration_tester',title:'Integration Test Engineer',department:'Integrations QA',responsibilities:["Verify API contracts and auth scopes","Test webhooks and retries","Document sandbox evidence"]},
  {id:'employee-data-engineer',role:'data_engineer',title:'Data Engineer',department:'Data Engineering',responsibilities:["Build validated ingestion pipelines","Maintain data lineage and quality","Protect tenant and privacy boundaries"]},
  {id:'employee-security-operations',role:'security_operations',title:'Security Operations Analyst',department:'Security Operations',responsibilities:["Triage security signals and vulnerabilities","Coordinate incident containment","Maintain evidence without exposing secrets"]},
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
    newlyAdded:31,
    existing:9,
    note:'Employee roles are configured in code; live execution requires an available provider and worker runtime.',
    employees:NEXORA_EMPLOYEES
  };
}
