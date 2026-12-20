import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";

export interface DagNode {
  id: string;
  kind: string;
  weight?: number;
  config?: Record<string, unknown>;
}

export interface DagEdge {
  from: string;
  to: string;
}

export interface DagValidationResult {
  valid: boolean;
  topologicalOrder: string[];
  error?: string;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
}

export function sha256Canonical(value: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(value), "utf8")
    .digest("hex");
}

export function validateDagKahn(
  nodes: DagNode[],
  edges: DagEdge[],
  maxNodes = 64,
  maxEdges = 256,
): DagValidationResult {
  if (nodes.length === 0) {
    return {
      valid: false,
      topologicalOrder: [],
      error: "DAG must contain at least one node.",
    };
  }
  if (nodes.length > maxNodes) {
    return {
      valid: false,
      topologicalOrder: [],
      error: `DAG exceeds maximum complexity (${maxNodes} nodes).`,
    };
  }
  if (edges.length > maxEdges) {
    return {
      valid: false,
      topologicalOrder: [],
      error: `DAG exceeds maximum complexity (${maxEdges} edges).`,
    };
  }

  const nodeIds = new Set<string>();
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      return {
        valid: false,
        topologicalOrder: [],
        error: `Duplicate DAG node id: ${node.id}`,
      };
    }
    nodeIds.add(node.id);
    inDegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      return {
        valid: false,
        topologicalOrder: [],
        error: `Edge references unknown node: ${edge.from} -> ${edge.to}`,
      };
    }
    if (edge.from === edge.to) {
      return {
        valid: false,
        topologicalOrder: [],
        error: `Self-cycle detected on node: ${edge.from}`,
      };
    }
    adjacency.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) || 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(id);
    }
  }
  queue.sort();

  const order: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    const neighbors = (adjacency.get(current) || []).slice().sort();
    for (const next of neighbors) {
      const nextDeg = (inDegree.get(next) || 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
        queue.sort();
      }
    }
  }

  if (order.length !== nodes.length) {
    return {
      valid: false,
      topologicalOrder: [],
      error: "Cycle detected in DAG via Kahn's topological sort.",
    };
  }

  return { valid: true, topologicalOrder: order };
}

export interface EncryptedSecretPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export function deriveAes256Key(secret: string): Buffer {
  if (secret.length < 32) {
    throw new Error("Encryption secret must be at least 32 characters.");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encryptSecretAes256Gcm(
  plaintext: string,
  secret: string,
): EncryptedSecretPayload {
  const key = deriveAes256Key(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

export function decryptSecretAes256Gcm(
  payload: EncryptedSecretPayload,
  secret: string,
): string {
  const key = deriveAes256Key(secret);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(payload.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export interface CloudEventEnvelope<T> {
  specversion: "1.0";
  id: string;
  source: string;
  type: string;
  subject: string;
  time: string;
  datacontenttype: "application/json";
  tenantid: string;
  signature: string;
  data: T;
}

export function buildCloudEventEnvelope<T>(params: {
  type: string;
  source: string;
  subject: string;
  tenantId: string;
  data: T;
  signingSecret: string;
  now?: Date;
}): CloudEventEnvelope<T> {
  const id = randomUUID();
  const time = (params.now || new Date()).toISOString();
  const unsigned = {
    specversion: "1.0" as const,
    id,
    source: params.source,
    type: params.type,
    subject: params.subject,
    time,
    datacontenttype: "application/json" as const,
    tenantid: params.tenantId,
    data: params.data,
  };
  const signature = signPayloadHmacSha256(
    canonicalJson(unsigned),
    params.signingSecret,
  );
  return { ...unsigned, signature };
}

export function computeLedgerEntryHash(params: {
  tenantId: string;
  featureCode: string;
  entityId: string;
  actorId: string;
  action: string;
  amountCents: number;
  payload: unknown;
  prevHash: string;
}): string {
  return sha256Canonical({
    tenantId: params.tenantId,
    featureCode: params.featureCode,
    entityId: params.entityId,
    actorId: params.actorId,
    action: params.action,
    amountCents: params.amountCents,
    payload: params.payload,
    prevHash: params.prevHash,
  });
}

export type CircuitState = "closed" | "open" | "half_open";

interface TenantBreakerBucket {
  failureTimestamps: number[];
  openedAt: number | null;
}

export class TenantCircuitBreaker {
  private readonly buckets = new Map<string, TenantBreakerBucket>();
  private readonly failureThreshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;

  constructor(options?: {
    failureThreshold?: number;
    windowMs?: number;
    cooldownMs?: number;
  }) {
    this.failureThreshold = options?.failureThreshold ?? 5;
    this.windowMs = options?.windowMs ?? 30_000;
    this.cooldownMs = options?.cooldownMs ?? 30_000;
  }

  private getBucket(tenantId: string): TenantBreakerBucket {
    let bucket = this.buckets.get(tenantId);
    if (!bucket) {
      bucket = { failureTimestamps: [], openedAt: null };
      this.buckets.set(tenantId, bucket);
    }
    return bucket;
  }

  getState(tenantId: string, nowMs = Date.now()): CircuitState {
    const bucket = this.getBucket(tenantId);
    if (bucket.openedAt !== null) {
      if (nowMs - bucket.openedAt >= this.cooldownMs) {
        return "half_open";
      }
      return "open";
    }
    return "closed";
  }

  canExecute(tenantId: string, nowMs = Date.now()): boolean {
    return this.getState(tenantId, nowMs) !== "open";
  }

  recordSuccess(tenantId: string): void {
    const bucket = this.getBucket(tenantId);
    bucket.failureTimestamps = [];
    bucket.openedAt = null;
  }

  recordFailure(tenantId: string, nowMs = Date.now()): CircuitState {
    const bucket = this.getBucket(tenantId);
    const cutoff = nowMs - this.windowMs;
    bucket.failureTimestamps = bucket.failureTimestamps.filter(
      (ts) => ts >= cutoff,
    );
    bucket.failureTimestamps.push(nowMs);
    if (bucket.failureTimestamps.length >= this.failureThreshold) {
      bucket.openedAt = nowMs;
      return "open";
    }
    return "closed";
  }
}

interface TokenBucketState {
  tokens: number;
  lastRefillMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class TenantAdaptiveRateLimiter {
  private readonly buckets = new Map<string, TokenBucketState>();
  private readonly capacity: number;
  private readonly refillPerSecond: number;

  constructor(options?: { capacity?: number; refillPerSecond?: number }) {
    this.capacity = options?.capacity ?? 60;
    this.refillPerSecond = options?.refillPerSecond ?? 1;
  }

  consume(tenantId: string, cost = 1, nowMs = Date.now()): RateLimitDecision {
    let bucket = this.buckets.get(tenantId);
    if (!bucket) {
      bucket = { tokens: this.capacity, lastRefillMs: nowMs };
      this.buckets.set(tenantId, bucket);
    }

    const elapsedSec = Math.max(0, (nowMs - bucket.lastRefillMs) / 1000);
    bucket.tokens = Math.min(
      this.capacity,
      bucket.tokens + elapsedSec * this.refillPerSecond,
    );
    bucket.lastRefillMs = nowMs;

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return {
        allowed: true,
        remaining: Math.floor(bucket.tokens),
        retryAfterSeconds: 0,
      };
    }

    const deficit = cost - bucket.tokens;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(deficit / this.refillPerSecond),
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }
}

export function createSseStream(
  events: Array<{ event: string; id?: string; data: unknown }>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const item of events) {
        const lines: string[] = [];
        if (item.id) {
          lines.push(`id: ${item.id}`);
        }
        lines.push(`event: ${item.event}`);
        lines.push(`data: ${JSON.stringify(item.data)}`);
        lines.push("");
        lines.push("");
        controller.enqueue(encoder.encode(lines.join("\n")));
      }
      controller.close();
    },
  });
}

export interface Ses2ErrorEnvelope {
  code: string;
  retryable: boolean;
  degraded_fallback_used: boolean;
  correlation_id: string;
  service: string;
  message: string;
}

export function buildSes2DegradedEnvelope(params: {
  serviceCode?: string;
  service: string;
  message: string;
  retryable?: boolean;
  degradedFallbackUsed?: boolean;
  correlationId?: string;
}): Ses2ErrorEnvelope {
  return {
    code: params.serviceCode ?? "OWN29_PROVIDER_UNAVAILABLE",
    retryable: params.retryable ?? true,
    degraded_fallback_used: params.degradedFallbackUsed ?? true,
    correlation_id: params.correlationId ?? randomUUID(),
    service: params.service,
    message: params.message,
  };
}

export function createCloudEvent10<T>(params: {
  type: string;
  source: string;
  subject: string;
  tenantId: string;
  data: T;
  signingSecret: string;
  now?: Date;
}): CloudEventEnvelope<T> {
  return buildCloudEventEnvelope(params);
}

export function verifyCloudEvent10Signature<T>(
  event: CloudEventEnvelope<T>,
  signingSecret: string,
): boolean {
  const { signature, ...unsigned } = event;
  if (!signature || typeof signature !== "string") {
    return false;
  }
  const expected = signPayloadHmacSha256(
    canonicalJson(unsigned),
    signingSecret,
  );
  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return timingSafeEqual(sigBuf, expBuf);
}

export function createSseProgressResponse(
  events: Array<{ event: string; id?: string; data: unknown }>,
  correlationId?: string,
): Response {
  const stream = createSseStream(events);
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Correlation-Id": correlationId ?? randomUUID(),
    },
  });
}
