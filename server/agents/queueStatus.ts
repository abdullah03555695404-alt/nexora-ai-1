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


export type SocialPublishingStatus =
  | 'pending'
  | 'queued'
  | 'approved'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'blocked';

/**
 * Translate the social publishing lifecycle into the shared agent queue
 * vocabulary. A failed post is retryable until its attempt budget is exhausted.
 */
export function socialStatusToQueueStatus(
  status: SocialPublishingStatus,
  options: { attempts?: number; maxAttempts?: number } = {}
): QueueStatus {
  switch (status) {
    case 'pending':
    case 'queued':
    case 'approved':
      return 'queued';
    case 'publishing':
      return 'running';
    case 'published':
      return 'succeeded';
    case 'blocked':
      return 'dead_letter';
    case 'failed': {
      const attempts = options.attempts ?? 0;
      const maxAttempts = options.maxAttempts ?? 5;
      if (!Number.isSafeInteger(attempts) || attempts < 0 ||
          !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
        throw new Error('SOCIAL_QUEUE_ATTEMPT_COUNT_INVALID');
      }
      return attempts >= maxAttempts ? 'dead_letter' : 'retry_wait';
    }
    default:
      throw new Error('SOCIAL_PUBLISHING_STATUS_INVALID');
  }
}
