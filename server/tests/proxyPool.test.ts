import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_PROXIES_UNAVAILABLE,
  UNKNOWN_PROXY_ID,
  ProxyPoolManager,
} from "../../src/proxy/pool.js";
import type { ProxyEndpoint } from "../../src/proxy/types.js";

function proxy(id: string): ProxyEndpoint {
  return {
    id,
    host: "proxy.example.invalid",
    port: 8080,
    protocol: "http",
    isHealthy: true,
    failCount: 0,
    cooldownUntil: 0,
    lastUsedAt: 0,
  };
}

function pool(count = 3): ProxyPoolManager {
  return new ProxyPoolManager(
    Array.from({ length: count }, (_, index) => proxy(`p${index + 1}`)),
    { maxFailuresBeforeCooldown: 3, cooldownMs: 120_000 },
  );
}

test("selects available proxies in round-robin order", () => {
  const manager = pool();
  assert.deepEqual(
    [manager.pickNext(1).id, manager.pickNext(2).id, manager.pickNext(3).id, manager.pickNext(4).id],
    ["p1", "p2", "p3", "p1"],
  );
});

test("opens cooldown after the configured failure threshold", () => {
  const manager = pool();
  manager.recordFailure("p1", 1_000);
  manager.recordFailure("p1", 1_001);
  manager.recordFailure("p1", 1_002);
  const state = manager.getSnapshot().find((item) => item.id === "p1");
  assert.equal(state?.isHealthy, false);
  assert.equal(state?.cooldownUntil, 121_002);
});

test("skips proxies while their cooldown is active", () => {
  const manager = pool();
  for (let i = 0; i < 3; i += 1) manager.recordFailure("p1", 1_000 + i);
  assert.equal(manager.pickNext(1_003).id, "p2");
});

test("recovers a proxy when its cooldown expires", () => {
  const manager = pool();
  for (let i = 0; i < 3; i += 1) manager.recordFailure("p1", 1_000 + i);
  const selected = manager.pickNext(121_002);
  assert.equal(selected.id, "p1");
  assert.equal(selected.isHealthy, true);
  assert.equal(selected.failCount, 0);
  assert.equal(selected.cooldownUntil, 0);
});

test("throws ALL_PROXIES_UNAVAILABLE when no proxy can be selected", () => {
  const manager = pool(2);
  for (let i = 0; i < 3; i += 1) {
    manager.recordFailure("p1", 1 + i);
    manager.recordFailure("p2", 1 + i);
  }
  assert.throws(() => manager.pickNext(4), ALL_PROXIES_UNAVAILABLE);
});

test("success resets failure and cooldown state", () => {
  const manager = pool();
  for (let i = 0; i < 3; i += 1) manager.recordFailure("p1", 1_000 + i);
  manager.recordSuccess("p1");
  const state = manager.getSnapshot().find((item) => item.id === "p1");
  assert.equal(state?.isHealthy, true);
  assert.equal(state?.failCount, 0);
  assert.equal(state?.cooldownUntil, 0);
});

test("rejects unknown proxy IDs", () => {
  const manager = pool();
  assert.throws(() => manager.recordSuccess("missing"), UNKNOWN_PROXY_ID);
  assert.throws(() => manager.recordFailure("missing", 1), UNKNOWN_PROXY_ID);
});

test("rejects invalid timestamps", () => {
  const manager = pool();
  assert.throws(() => manager.pickNext(Number.NaN), /INVALID_TIMESTAMP/);
  assert.throws(() => manager.recordFailure("p1", -1), /INVALID_TIMESTAMP/);
});

test("does not expose mutable internal proxy state", () => {
  const input = proxy("p1");
  const manager = new ProxyPoolManager([input], {
    maxFailuresBeforeCooldown: 3,
    cooldownMs: 120_000,
  });
  input.isHealthy = false;
  const snapshot = manager.getSnapshot();
  snapshot[0]!.isHealthy = false;
  assert.equal(manager.pickNext(1).isHealthy, true);
});

test("rejects duplicate proxy IDs and invalid pool configuration", () => {
  assert.throws(
    () => new ProxyPoolManager([proxy("same"), proxy("same")], {
      maxFailuresBeforeCooldown: 3,
      cooldownMs: 120_000,
    }),
    /INVALID_PROXY_ENDPOINT/,
  );
  assert.throws(
    () => new ProxyPoolManager([proxy("p1")], {
      maxFailuresBeforeCooldown: 0,
      cooldownMs: 120_000,
    }),
    /INVALID_PROXY_POOL_CONFIG/,
  );
});


test("does not mutate failure state when cooldown timestamp would overflow", () => {
  const manager = new ProxyPoolManager([proxy("p1")], {
    maxFailuresBeforeCooldown: 1,
    cooldownMs: 100,
  });
  assert.throws(
    () => manager.recordFailure("p1", Number.MAX_SAFE_INTEGER - 50),
    /INVALID_COOLDOWN_TIMESTAMP/,
  );
  const state = manager.getSnapshot()[0];
  assert.equal(state?.failCount, 0);
  assert.equal(state?.isHealthy, true);
  assert.equal(state?.cooldownUntil, 0);
});

test("rejects non-boolean runtime health state", () => {
  const malformed = {
    ...proxy("p1"),
    isHealthy: "yes",
  } as unknown as ProxyEndpoint;

  assert.throws(
    () => new ProxyPoolManager([malformed], {
      maxFailuresBeforeCooldown: 3,
      cooldownMs: 120_000,
    }),
    /INVALID_PROXY_ENDPOINT/,
  );
});

test("rejects fractional and unsafe endpoint timestamps", () => {
  const base = proxy("p1");
  for (const field of ["cooldownUntil", "lastUsedAt"] as const) {
    for (const value of [0.5, Number.MAX_SAFE_INTEGER + 1]) {
      const malformed = { ...base, [field]: value } as ProxyEndpoint;
      assert.throws(
        () => new ProxyPoolManager([malformed], {
          maxFailuresBeforeCooldown: 3,
          cooldownMs: 120_000,
        }),
        /INVALID_PROXY_ENDPOINT/,
      );
    }
  }
});
