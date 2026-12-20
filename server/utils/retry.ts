export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry?: (error: unknown) => boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 150;
const DEFAULT_MAX_DELAY_MS = 3_000;
const MAX_ATTEMPTS = 5;
const MAX_BASE_DELAY_MS = 5_000;
const MAX_DELAY_MS = 30_000;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function validateOptions(options: RetryOptions): void {
  const { attempts, baseDelayMs, maxDelayMs, shouldRetry, sleep: customSleep, random } = options;

  if (
    (attempts !== undefined &&
      (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > MAX_ATTEMPTS)) ||
    (baseDelayMs !== undefined &&
      (!Number.isSafeInteger(baseDelayMs) || baseDelayMs < 25 || baseDelayMs > MAX_BASE_DELAY_MS)) ||
    (maxDelayMs !== undefined &&
      (!Number.isSafeInteger(maxDelayMs) || maxDelayMs < 25 || maxDelayMs > MAX_DELAY_MS)) ||
    (shouldRetry !== undefined && typeof shouldRetry !== 'function') ||
    (customSleep !== undefined && typeof customSleep !== 'function') ||
    (random !== undefined && typeof random !== 'function')
  ) {
    throw new RangeError('RETRY_OPTIONS_INVALID');
  }

  const base = baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const max = maxDelayMs ?? Math.max(base, DEFAULT_MAX_DELAY_MS);
  if (max < base) throw new RangeError('RETRY_OPTIONS_INVALID');
}

export function isTransientDatabaseError(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  return ['08000', '08003', '08006', '08001', '57P01', '53300', '40001', '40P01'].includes(code);
}

/** Bounded retry with jitter. Never retries by default unless the error is transient. */
export async function retryTransient<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  validateOptions(options);

  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  const base = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const max = options.maxDelayMs ?? Math.max(base, DEFAULT_MAX_DELAY_MS);
  const wait = options.sleep ?? sleep;
  const random = options.random ?? Math.random;
  const shouldRetry = options.shouldRetry ?? isTransientDatabaseError;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= attempts || !shouldRetry(error)) throw error;

      const randomValue = random();
      if (!Number.isFinite(randomValue) || randomValue < 0 || randomValue >= 1) {
        throw new RangeError('RETRY_OPTIONS_INVALID');
      }

      const exponentialDelay = Math.min(max, base * 2 ** (attempt - 1));
      const delay = Math.floor(exponentialDelay * (0.5 + randomValue * 0.5));
      await wait(delay);
    }
  }
}
