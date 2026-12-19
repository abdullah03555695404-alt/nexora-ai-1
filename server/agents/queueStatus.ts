export const QUEUE_STATUSES = ['pending','queued','running','retry_wait','succeeded','failed','dead_letter'] as const;
export type QueueStatus = typeof QUEUE_STATUSES[number];
export type QueueStatusInput = QueueStatus | 'leased' | 'retry' | 'done' | 'completed' | 'dead-letter' | 'retrying';
const aliases: Record<string, QueueStatus> = {
  pending:'pending', queued:'queued', running:'running', leased:'running',
  retry_wait:'retry_wait', retry:'retry_wait', retrying:'retry_wait',
  succeeded:'succeeded', done:'succeeded', completed:'succeeded',
  failed:'failed', blocked:'dead_letter', dead_letter:'dead_letter', 'dead-letter':'dead_letter'
};
export function normalizeQueueStatus(value: unknown): QueueStatus {
  if (typeof value !== 'string') throw new Error('QUEUE_STATUS_INVALID');
  const status = aliases[value.trim().toLowerCase()];
  if (!status) throw new Error('QUEUE_STATUS_INVALID');
  return status;
}
export function queueStatusToLegacy(status: QueueStatus): 'queued'|'running'|'retry_wait'|'succeeded'|'failed'|'dead_letter' {
  return status === 'pending' ? 'queued' : status;
}
