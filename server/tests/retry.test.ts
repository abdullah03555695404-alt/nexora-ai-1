import test from 'node:test';
import assert from 'node:assert/strict';
import { retryTransient, isTransientDatabaseError } from '../utils/retry.ts';

test('retryTransient retries only when the predicate explicitly allows it', async () => {
  let calls = 0;
  const waits: number[] = [];
  const result = await retryTransient(async () => {
    calls += 1;
    if (calls < 3) throw new Error('temporary upstream failure');
    return 'ok';
  }, {
    attempts: 3,
    baseDelayMs: 100,
    maxDelayMs: 500,
    shouldRetry: () => true,
    random: () => 0,
    sleep: async (ms) => { waits.push(ms); },
  });

  assert.equal(result, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(waits, [50, 100]);
});

test('retryTransient stops after the configured attempt limit', async () => {
  let calls = 0;
  await assert.rejects(() => retryTransient(async () => {
    calls += 1;
    throw new Error('permanent failure');
  }, {
    attempts: 2,
    shouldRetry: () => true,
    sleep: async () => {},
    random: () => 0,
  }), /permanent failure/);
  assert.equal(calls, 2);
});

test('retryTransient does not retry when shouldRetry returns false', async () => {
  let calls = 0;
  await assert.rejects(() => retryTransient(async () => {
    calls += 1;
    throw new Error('invalid credentials');
  }, {
    attempts: 5,
    shouldRetry: () => false,
    sleep: async () => {},
  }), /invalid credentials/);
  assert.equal(calls, 1);
});

test('retryTransient caps exponential delay at maxDelayMs', async () => {
  const waits: number[] = [];
  let calls = 0;
  await assert.rejects(() => retryTransient(async () => {
    calls += 1;
    throw new Error('retry');
  }, {
    attempts: 4,
    baseDelayMs: 100,
    maxDelayMs: 150,
    shouldRetry: () => true,
    random: () => 0,
    sleep: async (ms) => { waits.push(ms); },
  }), /retry/);
  assert.equal(calls, 4);
  assert.deepEqual(waits, [50, 75, 75]);
});

test('retryTransient rejects invalid retry configuration instead of silently clamping it', async () => {
  const invalidOptions = [
    { attempts: 0 },
    { attempts: 6 },
    { attempts: 1.5 },
    { baseDelayMs: 0 },
    { baseDelayMs: -1 },
    { baseDelayMs: 5_001 },
    { maxDelayMs: 0 },
    { baseDelayMs: 500, maxDelayMs: 499 },
    { random: () => -0.1 },
    { random: () => 1 },
    { random: () => Number.NaN },
  ];

  for (const options of invalidOptions) {
    await assert.rejects(
      () => retryTransient(async () => {
        throw new Error('operation failure');
      }, { ...options, shouldRetry: () => true }),
      /RETRY_OPTIONS_INVALID/,
    );
  }
});

test('default retry predicate recognizes only the documented transient database codes', () => {
  assert.equal(isTransientDatabaseError({ code: '08006' }), true);
  assert.equal(isTransientDatabaseError({ code: '40001' }), true);
  assert.equal(isTransientDatabaseError({ code: '23505' }), false);
  assert.equal(isTransientDatabaseError(new Error('socket timeout')), false);
});
