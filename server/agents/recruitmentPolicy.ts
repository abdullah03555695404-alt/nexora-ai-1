import type {ToolCandidate} from './contracts.ts';

/**
 * Recruitment is discovery-only and free-first. A candidate must explicitly
 * declare a free tier, have zero estimated cost, and expose a valid quota.
 * Paid or ambiguous providers remain rejected even when a budget is supplied.
 */
export function isCandidateWithinFreeTierPolicy(
  candidate:ToolCandidate,
  remainingBudgetMicros:number
):boolean {
  return candidate.freeTier===true&&
    Number.isSafeInteger(candidate.estimatedCostMicros)&&
    candidate.estimatedCostMicros===0&&
    Number.isSafeInteger(candidate.dailyQuota)&&candidate.dailyQuota>0&&
    Number.isSafeInteger(remainingBudgetMicros)&&remainingBudgetMicros>=0;
}
