export type Department = 'management'|'planning'|'hr'|'accounting'|'research'|'writing'|'image'|'video'|'website'|'app'|'files'|'delivery'|'qa';
export type AgentState = 'candidate'|'testing'|'active'|'canary'|'paused'|'retired'|'quarantined';
export type CompanyTaskState = 'queued'|'leased'|'running'|'retry_wait'|'succeeded'|'failed'|'dead_letter'|'cancelled';
export interface AgentContract { id:string; name:string; department:Department; state:AgentState; capabilities:string[]; provider:string; model:string; maxCostMicros:number; maxRequestsPerDay:number; performanceScore:number|null; lastEvaluatedAt:string|null; }
export interface CompanyTaskContract { id:string; department:Department; kind:string; title:string; prompt:string; priority:number; state:CompanyTaskState; assignedAgentId:string|null; attempt:number; maxAttempts:number; checkpoint:Record<string,unknown>; result:Record<string,unknown>|null; idempotencyKey:string; }
export interface ToolCandidate { name:string; provider:string; apiBaseUrl:string; docsUrl:string; capabilities:string[]; estimatedCostMicros:number; dailyQuota:number; freeTier:boolean; }
export interface ToolEvaluation { verified:boolean; testPassed:boolean; latencyMs:number; qualityScore:number; estimatedCostMicros:number; quotaRemaining:number; reason?:string; }
export interface DepartmentReport { department:Department; tasksCreated:number; succeeded:number; failed:number; deadLettered:number; outputs:number|null; verifiedEngagement:number|null; costMicros:number|null; }
export interface CompanyReport { day:string; activeAgents:number; hired:number; retired:number; tasksCreated:number; succeeded:number; failed:number; successRate:number|null; costMicros:number|null; quotaUsed:number|null; quotaLimit:number|null; departments:DepartmentReport[]; goals:string[]; evidence:string[]; }
export const DEPARTMENTS:Department[]=['management','planning','hr','accounting','research','writing','image','video','website','app','files','delivery','qa'];
