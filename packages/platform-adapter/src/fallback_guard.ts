import { randomUUID } from "node:crypto";

export interface Ses2ProviderErrorEnvelope {
  code: "OWN29_PROVIDER_UNAVAILABLE" | "OWN01_PROVIDER_UNAVAILABLE" | string;
  retryable: boolean;
  degraded_fallback_used: boolean;
  correlation_id: string;
  message: string;
  upstream_status?: number;
}

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface FallbackGuardConfig {
  serviceCode?: string;
  failureThreshold?: number;
  windowMs?: number;
  cooldownMs?: number;
  nowMs?: () => number;
}

export interface FallbackExecutionResult<T> {
  ok: boolean;
  value: T;
  degraded: boolean;
  envelope?: Ses2ProviderErrorEnvelope;
}

function extractUpstreamStatus(error: unknown): number | undefined {
  if (error !== null && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.upstream_status === "number") {
      return record.upstream_status;
    }
    if (typeof record.status === "number") {
      return record.status;
    }
    if (typeof record.statusCode === "number") {
      return record.statusCode;
    }
  }
  return undefined;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.length > 0) {
    return error;
  }
  return "Upstream P1 provider call failed";
}

export class P1FallbackGuard {
  private readonly serviceCode: string;
  private readonly failureThreshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly nowMs: () => number;
  private state: CircuitState = "CLOSED";
  private failureTimestamps: number[] = [];
  private openedAtMs: number | null = null;

  constructor(config: FallbackGuardConfig = {}) {
    this.serviceCode = config.serviceCode ?? "OWN29_PROVIDER_UNAVAILABLE";
    this.failureThreshold = config.failureThreshold ?? 5;
    this.windowMs = config.windowMs ?? 30_000;
    this.cooldownMs = config.cooldownMs ?? 30_000;
    this.nowMs = config.nowMs ?? (() => Date.now());
  }

  private pruneWindow(now: number): void {
    const cutoff = now - this.windowMs;
    this.failureTimestamps = this.failureTimestamps.filter(
      (ts) => ts >= cutoff,
    );
  }

  private syncState(now: number): void {
    if (this.state === "OPEN" && this.openedAtMs !== null) {
      if (now - this.openedAtMs >= this.cooldownMs) {
        this.state = "HALF_OPEN";
      }
    }
  }

  getState(): CircuitState {
    const now = this.nowMs();
    this.pruneWindow(now);
    this.syncState(now);
    return this.state;
  }

  async execute<T>(
    operation: () => Promise<T>,
    fallback: (envelope: Ses2ProviderErrorEnvelope) => Promise<T> | T,
    correlationId: string = randomUUID(),
  ): Promise<FallbackExecutionResult<T>> {
    const now = this.nowMs();
    this.pruneWindow(now);
    this.syncState(now);

    if (this.state === "OPEN") {
      const envelope: Ses2ProviderErrorEnvelope = {
        code: this.serviceCode,
        retryable: true,
        degraded_fallback_used: true,
        correlation_id: correlationId,
        message: `Circuit breaker OPEN for ${this.serviceCode}; degraded fallback invoked`,
      };
      const value = await fallback(envelope);
      return { ok: false, value, degraded: true, envelope };
    }

    try {
      const value = await operation();
      this.failureTimestamps = [];
      this.openedAtMs = null;
      this.state = "CLOSED";
      return { ok: true, value, degraded: false };
    } catch (error: unknown) {
      const failureTime = this.nowMs();
      this.pruneWindow(failureTime);
      this.failureTimestamps.push(failureTime);

      if (
        this.state === "HALF_OPEN" ||
        this.failureTimestamps.length >= this.failureThreshold
      ) {
        this.state = "OPEN";
        this.openedAtMs = failureTime;
      }

      const upstreamStatus = extractUpstreamStatus(error);
      const envelope: Ses2ProviderErrorEnvelope = {
        code: this.serviceCode,
        retryable: true,
        degraded_fallback_used: true,
        correlation_id: correlationId,
        message: extractErrorMessage(error),
        ...(upstreamStatus !== undefined
          ? { upstream_status: upstreamStatus }
          : {}),
      };

      const value = await fallback(envelope);
      return { ok: false, value, degraded: true, envelope };
    }
  }
}
