export type ProxyProtocol = "http" | "https" | "socks5";

export interface ProxyEndpoint {
  readonly id: string;
  readonly host: string;
  readonly port: number;
  readonly protocol: ProxyProtocol;
  isHealthy: boolean;
  failCount: number;
  cooldownUntil: number;
  lastUsedAt: number;
}

export interface ProxyPoolConfig {
  readonly maxFailuresBeforeCooldown: number;
  readonly cooldownMs: number;
}

export type ProxyHealthState = "healthy" | "cooldown";
