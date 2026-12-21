import type {
  ProxyEndpoint,
  ProxyPoolConfig,
} from "./types.js";

export class ALL_PROXIES_UNAVAILABLE extends Error {
  readonly code = "ALL_PROXIES_UNAVAILABLE";

  constructor() {
    super("No healthy proxy is currently available.");
    this.name = "ALL_PROXIES_UNAVAILABLE";
  }
}

export class UNKNOWN_PROXY_ID extends Error {
  readonly code = "UNKNOWN_PROXY_ID";

  constructor() {
    super("The requested proxy ID does not exist in this pool.");
    this.name = "UNKNOWN_PROXY_ID";
  }
}

export class ProxyPoolManager {
  private readonly proxies: ProxyEndpoint[];
  private readonly config: ProxyPoolConfig;
  private cursor = 0;

  constructor(
    proxies: readonly ProxyEndpoint[],
    config: ProxyPoolConfig,
  ) {
    if (
      !Number.isSafeInteger(config.maxFailuresBeforeCooldown) ||
      config.maxFailuresBeforeCooldown <= 0 ||
      !Number.isSafeInteger(config.cooldownMs) ||
      config.cooldownMs <= 0
    ) {
      throw new RangeError("INVALID_PROXY_POOL_CONFIG");
    }

    const ids = new Set<string>();

    for (const proxy of proxies) {
      if (
        typeof proxy.id !== "string" ||
        proxy.id.trim().length === 0 ||
        ids.has(proxy.id) ||
        typeof proxy.host !== "string" ||
        proxy.host.trim().length === 0 ||
        !Number.isInteger(proxy.port) ||
        proxy.port < 1 ||
        proxy.port > 65_535 ||
        !["http", "https", "socks5"].includes(proxy.protocol) ||
        typeof proxy.isHealthy !== "boolean" ||
        !Number.isSafeInteger(proxy.failCount) ||
        proxy.failCount < 0 ||
        !Number.isSafeInteger(proxy.cooldownUntil) ||
        proxy.cooldownUntil < 0 ||
        !Number.isSafeInteger(proxy.lastUsedAt) ||
        proxy.lastUsedAt < 0
      ) {
        throw new TypeError("INVALID_PROXY_ENDPOINT");
      }

      ids.add(proxy.id);
    }

    this.config = { ...config };
    this.proxies = proxies.map((proxy) => ({ ...proxy }));
  }

  /**
   * Selects the next healthy proxy using round-robin.
   * An expired cooldown is recovered only when the proxy is inspected.
   */
  pickNext(now: number): ProxyEndpoint {
    this.validateTimestamp(now);

    const total = this.proxies.length;
    if (total === 0) {
      throw new ALL_PROXIES_UNAVAILABLE();
    }

    for (let offset = 0; offset < total; offset += 1) {
      const index = (this.cursor + offset) % total;
      const proxy = this.proxies[index];

      if (!proxy) continue;

      if (!proxy.isHealthy && now >= proxy.cooldownUntil) {
        proxy.isHealthy = true;
        proxy.failCount = 0;
        proxy.cooldownUntil = 0;
      }

      if (!proxy.isHealthy) continue;

      proxy.lastUsedAt = now;
      this.cursor = (index + 1) % total;

      return { ...proxy };
    }

    throw new ALL_PROXIES_UNAVAILABLE();
  }

  recordSuccess(id: string): void {
    const proxy = this.getProxy(id);
    proxy.failCount = 0;
    proxy.cooldownUntil = 0;
    proxy.isHealthy = true;
  }

  recordFailure(id: string, now: number): void {
    this.validateTimestamp(now);

    const proxy = this.getProxy(id);
    const nextFailCount = proxy.failCount + 1;

    if (!Number.isSafeInteger(nextFailCount)) {
      throw new RangeError("INVALID_FAILURE_COUNT");
    }

    if (nextFailCount >= this.config.maxFailuresBeforeCooldown) {
      const cooldownUntil = now + this.config.cooldownMs;

      if (!Number.isSafeInteger(cooldownUntil)) {
        throw new RangeError("INVALID_COOLDOWN_TIMESTAMP");
      }

      // Validate every derived value before mutating shared pool state.
      proxy.failCount = nextFailCount;
      proxy.isHealthy = false;
      proxy.cooldownUntil = cooldownUntil;
      return;
    }

    proxy.failCount = nextFailCount;
  }

  getSnapshot(): ProxyEndpoint[] {
    return this.proxies.map((proxy) => ({ ...proxy }));
  }

  private getProxy(id: string): ProxyEndpoint {
    const proxy = this.proxies.find((candidate) => candidate.id === id);

    if (!proxy) {
      throw new UNKNOWN_PROXY_ID();
    }

    return proxy;
  }

  private validateTimestamp(now: number): void {
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new RangeError("INVALID_TIMESTAMP");
    }
  }
}
