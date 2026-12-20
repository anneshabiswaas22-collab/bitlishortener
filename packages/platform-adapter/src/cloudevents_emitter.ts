import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export interface CloudEvent10<T = Record<string, unknown>> {
  specversion: "1.0";
  id: string;
  source: string;
  type: string;
  subject?: string;
  time: string;
  datacontenttype: "application/json";
  tenantid: string;
  correlationid: string;
  data: T;
  signature: string;
}

export interface CloudEventsEmitterOptions {
  source: string;
  signingSecret: string;
  transport?: (event: CloudEvent10) => Promise<void>;
}

export interface EmitCloudEventParams<T = Record<string, unknown>> {
  type: string;
  tenantId: string;
  correlationId: string;
  subject?: string;
  data: T;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function buildCanonicalPayload<T>(
  event: Omit<CloudEvent10<T>, "signature">,
): string {
  const payload: Record<string, unknown> = {
    specversion: event.specversion,
    id: event.id,
    source: event.source,
    type: event.type,
    time: event.time,
    datacontenttype: event.datacontenttype,
    tenantid: event.tenantid,
    correlationid: event.correlationid,
    data: event.data,
  };
  if (event.subject !== undefined) {
    payload.subject = event.subject;
  }
  return JSON.stringify(canonicalizeValue(payload));
}

function signCanonicalPayload(
  canonicalPayload: string,
  signingSecret: string,
): string {
  return createHmac("sha256", signingSecret)
    .update(canonicalPayload, "utf8")
    .digest("hex");
}

export function verifySignature(
  event: CloudEvent10,
  signingSecret: string,
): boolean {
  if (
    !signingSecret ||
    typeof event.signature !== "string" ||
    event.signature.length === 0
  ) {
    return false;
  }
  const { signature, ...unsignedEvent } = event;
  const canonicalPayload = buildCanonicalPayload(unsignedEvent);
  const expectedHex = signCanonicalPayload(canonicalPayload, signingSecret);

  const actualBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

export class CloudEventsEmitter {
  private readonly source: string;
  private readonly signingSecret: string;
  private readonly transport?: (event: CloudEvent10) => Promise<void>;
  private readonly buffer: CloudEvent10[] = [];

  constructor(options: CloudEventsEmitterOptions) {
    if (!options.source || options.source.trim().length === 0) {
      throw new Error("CloudEventsEmitter requires a non-empty source");
    }
    if (!options.signingSecret || options.signingSecret.length === 0) {
      throw new Error("CloudEventsEmitter requires a non-empty signingSecret");
    }
    this.source = options.source;
    this.signingSecret = options.signingSecret;
    this.transport = options.transport;
  }

  async emit<T = Record<string, unknown>>(
    params: EmitCloudEventParams<T>,
  ): Promise<CloudEvent10<T>> {
    const unsignedEvent: Omit<CloudEvent10<T>, "signature"> = {
      specversion: "1.0",
      id: randomUUID(),
      source: this.source,
      type: params.type,
      ...(params.subject !== undefined ? { subject: params.subject } : {}),
      time: new Date().toISOString(),
      datacontenttype: "application/json",
      tenantid: params.tenantId,
      correlationid: params.correlationId,
      data: params.data,
    };

    const canonicalPayload = buildCanonicalPayload(unsignedEvent);
    const signature = signCanonicalPayload(
      canonicalPayload,
      this.signingSecret,
    );
    const event: CloudEvent10<T> = {
      ...unsignedEvent,
      signature,
    };

    this.buffer.push(event as unknown as CloudEvent10);
    if (this.transport) {
      await this.transport(event as unknown as CloudEvent10);
    }

    return event;
  }

  getBuffer(): ReadonlyArray<CloudEvent10> {
    return [...this.buffer];
  }

  clearBuffer(): void {
    this.buffer.length = 0;
  }
}
