export type AgentRole='planner'|'researcher'|'coder'|'tester'|'reviewer'|'image'|'website'|'app'|'writer';
export const SUPPORTED_TASK_KINDS=['research','code','image','website','app','qa','writing'] as const;
export type TaskKind=(typeof SUPPORTED_TASK_KINDS)[number];
export function isTaskKind(value:unknown):value is TaskKind {
  return typeof value==='string'&&(SUPPORTED_TASK_KINDS as readonly string[]).includes(value);
}
export type TaskStatus='queued'|'running'|'completed'|'failed'|'dead_letter'|'cancelled';
export interface AgentTask {id:string;ownerId:string;kind:TaskKind;title:string;prompt:string;status:TaskStatus;assignedRole:AgentRole|null;attempts:number;maxAttempts:number;priority:number;payload:Record<string,unknown>;result:string|null;error:string|null;createdAt:number;updatedAt:number;}
export interface AgentPolicy {maxConcurrent:number;maxAttempts:number;leaseMs:number;maxTasksPerDispatch:number;dailyTaskBudget:number;backlogScaleThreshold:number;}
export const DEFAULT_AGENT_POLICY:AgentPolicy={maxConcurrent:4,maxAttempts:3,leaseMs:90000,maxTasksPerDispatch:2,dailyTaskBudget:100,backlogScaleThreshold:8};
export const ROLE_SYSTEM_PROMPTS:Record<AgentRole,string>={
planner:'Plan work into ordered, testable tasks. Never claim tests ran without evidence.',
researcher:'Separate verified facts from assumptions. Do not invent citations.',
coder:'Produce secure, maintainable code and exact implementation steps. Never claim a commit or execution occurred.',
tester:'Create executable tests and assess only supplied evidence. Mark unrun checks NOT RUN.',
reviewer:'Independently identify security, reliability, privacy, and cost risks.',
image:'Create a structured image-generation brief including prompt, negative prompt, size, ratio, and style. Do not claim rendering.',
website:'Create responsive website plans, page maps, accessibility requirements, and implementation tasks.',
app:'Create app architecture, data contracts, API design, security model, implementation and test tasks.',
writer:'Write clear, accurate, well-structured content. Preserve source meaning, label uncertainty, and never fabricate facts or citations.'
};