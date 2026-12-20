import { z } from "zod";
import {
  authorizeR29Request,
  extractRequestedTenantId,
  getR29Batch1Runtime,
  type R29Batch1Runtime,
} from "../../shared/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
  type F02StateRow,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  createSseStream,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F02_FEATURE_CODE = "R29-F02";
export const F02_ROUTE_KEY =
  "/api/v2/bitlishortener/conversion-revenue-attribution-engine";
export const F02_CLOUD_EVENT_TYPE =
  "com.meridian.r29.conversion_revenue_attribution_engine.v1";
export const F02_CLOUD_EVENT_SOURCE =
  "/meridian/r29/conversion-revenue-attribution-engine";

export const ATTRIBUTION_MODELS = [
  "first_touch",
  "last_touch",
  "linear",
  "time_decay",
] as const;

export type AttributionModel = (typeof ATTRIBUTION_MODELS)[number];

export const PIPELINE_STATUSES = ["active", "paused", "archived"] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

const isoTimestampSchema = z
  .string()
  .trim()
  .min(1, "Timestamp is required.")
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "Timestamp must be a valid ISO-8601 date string.",
  });

export const f02TouchpointSchema = z.object({
  touchpointId: z.string().trim().min(1).max(128),
  channel: z.string().trim().min(1).max(64),
  campaignId: z.string().trim().min(1).max(128).optional(),
  linkId: z.string().trim().min(1).max(128).optional(),
  timestamp: isoTimestampSchema,
  weight: z.number().positive().max(1000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f02ConversionEventSchema = z.object({
  conversionId: z.string().trim().min(1).max(128),
  revenueCents: z.number().int().min(0).max(1_000_000_000_000),
  convertedAt: isoTimestampSchema,
  touchpoints: z.array(f02TouchpointSchema).min(1).max(128),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f02CreateSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  pipelineName: z.string().trim().min(1).max(160),
  attributionModel: z.enum(ATTRIBUTION_MODELS).default("time_decay"),
  windowDays: z.number().int().min(1).max(365).default(30),
  maxConcurrency: z.number().int().min(1).max(64).default(8),
  backpressureThreshold: z.number().int().min(1).max(10_000).default(256),
  halfLifeDays: z.number().positive().max(365).default(7),
  status: z.enum(PIPELINE_STATUSES).default("active"),
  conversions: z.array(f02ConversionEventSchema).max(5000).default([]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f02UpdateSchema = z.object({
  id: z.string().trim().min(1).max(128),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.number().int().min(1),
  pipelineName: z.string().trim().min(1).max(160).optional(),
  attributionModel: z.enum(ATTRIBUTION_MODELS).optional(),
  windowDays: z.number().int().min(1).max(365).optional(),
  maxConcurrency: z.number().int().min(1).max(64).optional(),
  backpressureThreshold: z.number().int().min(1).max(10_000).optional(),
  halfLifeDays: z.number().positive().max(365).optional(),
  status: z.enum(PIPELINE_STATUSES).optional(),
  conversions: z.array(f02ConversionEventSchema).max(5000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f02DeleteSchema = z.object({
  id: z.string().trim().min(1).max(128),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.number().int().min(1).optional(),
});

export type F02TouchpointInput = z.infer<typeof f02TouchpointSchema>;
export type F02ConversionEventInput = z.infer<typeof f02ConversionEventSchema>;
export type F02CreateInput = z.infer<typeof f02CreateSchema>;
export type F02UpdateInput = z.infer<typeof f02UpdateSchema>;
export type F02DeleteInput = z.infer<typeof f02DeleteSchema>;

export interface TouchpointAllocation {
  touchpointId: string;
  channel: string;
  campaignId: string | null;
  linkId: string | null;
  timestamp: string;
  weight: number;
  attributedCents: number;
  shareBps: number;
}

export interface ConversionAttributionResult {
  conversionId: string;
  convertedAt: string;
  revenueCents: number;
  attributedTotalCents: number;
  roundingDriftCents: number;
  allocations: TouchpointAllocation[];
}

export interface ChannelRevenueSummary {
  channel: string;
  attributedCents: number;
  touchpointCount: number;
}

export interface StreamingBackpressureTelemetry {
  maxConcurrency: number;
  backpressureThreshold: number;
  peakInFlight: number;
  effectiveMinConcurrency: number;
  backpressureEvents: number;
  processedCount: number;
  zeroCopyCursorAdvances: number;
}

export interface AttributionBatchSummary {
  attributionModel: AttributionModel;
  windowDays: number;
  halfLifeDays: number;
  totalRevenueCents: number;
  totalAttributedCents: number;
  roundingDriftCents: number;
  totalConversions: number;
  checksumSha256: string;
  channelBreakdown: ChannelRevenueSummary[];
  conversions: ConversionAttributionResult[];
  telemetry: StreamingBackpressureTelemetry;
}

export interface F02CloudEventData {
  action: "pipeline.created" | "pipeline.updated" | "pipeline.deleted";
  pipelineId: string;
  pipelineName: string;
  attributionModel: string;
  totalRevenueCents: number;
  totalConversions: number;
  checksumSha256: string;
  version: number;
  auditEntryHash: string;
}

const MS_PER_DAY = 86_400_000;
const WEIGHT_EPSILON = 1e-12;

interface IndexedTouchpoint {
  index: number;
  timestampMs: number;
  touchpoint: F02TouchpointInput;
}

function distributeIntegerCentsExact(
  totalCents: number,
  weights: ReadonlyArray<number>,
  tieBreakIds: ReadonlyArray<string>,
): number[] {
  const count = weights.length;
  const allocated = new Array<number>(count);
  for (let i = 0; i < count; i += 1) {
    allocated[i] = 0;
  }

  if (count === 0 || totalCents <= 0) {
    return allocated;
  }

  let weightSum = 0;
  for (let i = 0; i < count; i += 1) {
    const w = weights[i];
    if (w > 0 && Number.isFinite(w)) {
      weightSum += w;
    }
  }

  if (weightSum <= 0) {
    return allocated;
  }

  const remainders: Array<{
    index: number;
    remainder: number;
    weight: number;
    tieBreakId: string;
  }> = new Array(count);

  let floorSum = 0;
  for (let i = 0; i < count; i += 1) {
    const w = weights[i] > 0 && Number.isFinite(weights[i]) ? weights[i] : 0;
    const exact = (totalCents * w) / weightSum;
    const floored = Math.floor(exact);
    allocated[i] = floored;
    floorSum += floored;
    remainders[i] = {
      index: i,
      remainder: exact - floored,
      weight: w,
      tieBreakId: tieBreakIds[i],
    };
  }

  let residual = totalCents - floorSum;
  if (residual > 0) {
    remainders.sort((a, b) => {
      if (Math.abs(b.remainder - a.remainder) > WEIGHT_EPSILON) {
        return b.remainder - a.remainder;
      }
      if (Math.abs(b.weight - a.weight) > WEIGHT_EPSILON) {
        return b.weight - a.weight;
      }
      return a.tieBreakId < b.tieBreakId
        ? -1
        : a.tieBreakId > b.tieBreakId
          ? 1
          : a.index - b.index;
    });

    for (let i = 0; i < residual && i < remainders.length; i += 1) {
      allocated[remainders[i].index] += 1;
    }
  }

  return allocated;
}

export function attributeSingleConversion(
  conversion: F02ConversionEventInput,
  model: AttributionModel,
  windowDays: number,
  halfLifeDays = 7,
): ConversionAttributionResult {
  const convertedMs = Date.parse(conversion.convertedAt);
  const windowStartMs = convertedMs - windowDays * MS_PER_DAY;

  const indexed: IndexedTouchpoint[] = new Array(conversion.touchpoints.length);
  for (let i = 0; i < conversion.touchpoints.length; i += 1) {
    const tp = conversion.touchpoints[i];
    indexed[i] = {
      index: i,
      timestampMs: Date.parse(tp.timestamp),
      touchpoint: tp,
    };
  }

  indexed.sort((a, b) => {
    if (a.timestampMs !== b.timestampMs) {
      return a.timestampMs - b.timestampMs;
    }
    if (a.touchpoint.touchpointId !== b.touchpoint.touchpointId) {
      return a.touchpoint.touchpointId < b.touchpoint.touchpointId ? -1 : 1;
    }
    return a.index - b.index;
  });

  const inWindow: IndexedTouchpoint[] = [];
  for (let i = 0; i < indexed.length; i += 1) {
    const item = indexed[i];
    if (item.timestampMs >= windowStartMs && item.timestampMs <= convertedMs) {
      inWindow.push(item);
    }
  }

  const eligible = inWindow.length > 0 ? inWindow : indexed;
  const count = eligible.length;
  const weights = new Array<number>(count);
  const tieBreakIds = new Array<string>(count);

  for (let i = 0; i < count; i += 1) {
    const entry = eligible[i];
    const baseWeight = entry.touchpoint.weight ?? 1;
    tieBreakIds[i] = entry.touchpoint.touchpointId;

    if (model === "first_touch") {
      weights[i] = i === 0 ? 1 : 0;
    } else if (model === "last_touch") {
      weights[i] = i === count - 1 ? 1 : 0;
    } else if (model === "linear") {
      weights[i] = baseWeight;
    } else {
      const ageDays = Math.max(
        0,
        (convertedMs - entry.timestampMs) / MS_PER_DAY,
      );
      const decayFactor = Math.pow(2, -ageDays / Math.max(0.01, halfLifeDays));
      weights[i] = decayFactor * baseWeight;
    }
  }

  const allocatedCents = distributeIntegerCentsExact(
    conversion.revenueCents,
    weights,
    tieBreakIds,
  );
  const shareBpsList = distributeIntegerCentsExact(
    conversion.revenueCents > 0 ? 10_000 : 0,
    weights,
    tieBreakIds,
  );

  let attributedTotalCents = 0;
  const allocations: TouchpointAllocation[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const tp = eligible[i].touchpoint;
    const cents = allocatedCents[i];
    attributedTotalCents += cents;
    allocations[i] = {
      touchpointId: tp.touchpointId,
      channel: tp.channel,
      campaignId: tp.campaignId ?? null,
      linkId: tp.linkId ?? null,
      timestamp: tp.timestamp,
      weight: Math.round(weights[i] * 1_000_000) / 1_000_000,
      attributedCents: cents,
      shareBps: shareBpsList[i],
    };
  }

  return {
    conversionId: conversion.conversionId,
    convertedAt: conversion.convertedAt,
    revenueCents: conversion.revenueCents,
    attributedTotalCents,
    roundingDriftCents: conversion.revenueCents - attributedTotalCents,
    allocations,
  };
}

export async function computeStreamingAttributionBatch(params: {
  conversions: ReadonlyArray<F02ConversionEventInput>;
  attributionModel: AttributionModel;
  windowDays: number;
  halfLifeDays?: number;
  maxConcurrency: number;
  backpressureThreshold: number;
}): Promise<AttributionBatchSummary> {
  const halfLifeDays = params.halfLifeDays ?? 7;
  const totalCount = params.conversions.length;
  const maxConcurrency = Math.max(1, params.maxConcurrency);
  const backpressureThreshold = Math.max(1, params.backpressureThreshold);

  const results = new Array<ConversionAttributionResult>(totalCount);
  let cursor = 0;
  let inFlight = 0;
  let peakInFlight = 0;
  let effectiveConcurrency = maxConcurrency;
  let effectiveMinConcurrency = maxConcurrency;
  let backpressureEvents = 0;
  let processedCount = 0;
  let zeroCopyCursorAdvances = 0;

  const stream = new ReadableStream<number>({
    pull(controller) {
      if (cursor >= totalCount) {
        controller.close();
        return;
      }
      const nextIndex = cursor;
      cursor += 1;
      zeroCopyCursorAdvances += 1;
      controller.enqueue(nextIndex);
    },
  });

  const reader = stream.getReader();

  const runWorker = async (): Promise<void> => {
    for (;;) {
      const remaining = totalCount - processedCount;
      if (
        remaining > backpressureThreshold &&
        inFlight >= effectiveConcurrency
      ) {
        backpressureEvents += 1;
        effectiveConcurrency = Math.max(
          1,
          Math.floor(effectiveConcurrency / 2),
        );
        if (effectiveConcurrency < effectiveMinConcurrency) {
          effectiveMinConcurrency = effectiveConcurrency;
        }
        await Promise.resolve();
      } else if (
        remaining <= Math.ceil(backpressureThreshold / 2) &&
        effectiveConcurrency < maxConcurrency
      ) {
        effectiveConcurrency = Math.min(
          maxConcurrency,
          effectiveConcurrency + 1,
        );
      }

      const next = await reader.read();
      if (next.done) {
        return;
      }

      const idx = next.value;
      inFlight += 1;
      if (inFlight > peakInFlight) {
        peakInFlight = inFlight;
      }

      try {
        const conversionRef = params.conversions[idx];
        results[idx] = attributeSingleConversion(
          conversionRef,
          params.attributionModel,
          params.windowDays,
          halfLifeDays,
        );
        processedCount += 1;
      } finally {
        inFlight -= 1;
      }

      if (idx % Math.max(1, backpressureThreshold) === 0) {
        await Promise.resolve();
      }
    }
  };

  const workerCount = Math.min(maxConcurrency, Math.max(1, totalCount));
  const workers: Array<Promise<void>> = new Array(workerCount);
  for (let w = 0; w < workerCount; w += 1) {
    workers[w] = runWorker();
  }
  await Promise.all(workers);

  let totalRevenueCents = 0;
  let totalAttributedCents = 0;
  const channelAccumulator: Record<
    string,
    { attributedCents: number; touchpointCount: number }
  > = {};

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    totalRevenueCents += item.revenueCents;
    totalAttributedCents += item.attributedTotalCents;
    for (let j = 0; j < item.allocations.length; j += 1) {
      const alloc = item.allocations[j];
      const existing = channelAccumulator[alloc.channel];
      if (existing) {
        existing.attributedCents += alloc.attributedCents;
        existing.touchpointCount += 1;
      } else {
        channelAccumulator[alloc.channel] = {
          attributedCents: alloc.attributedCents,
          touchpointCount: 1,
        };
      }
    }
  }

  const channelKeys = Object.keys(channelAccumulator).sort();
  const channelBreakdown: ChannelRevenueSummary[] = new Array(
    channelKeys.length,
  );
  for (let i = 0; i < channelKeys.length; i += 1) {
    const ch = channelKeys[i];
    channelBreakdown[i] = {
      channel: ch,
      attributedCents: channelAccumulator[ch].attributedCents,
      touchpointCount: channelAccumulator[ch].touchpointCount,
    };
  }

  const checksumSha256 = sha256Canonical({
    attributionModel: params.attributionModel,
    windowDays: params.windowDays,
    halfLifeDays,
    totalRevenueCents,
    totalAttributedCents,
    totalConversions: results.length,
    channelBreakdown,
    conversions: results,
  });

  return {
    attributionModel: params.attributionModel,
    windowDays: params.windowDays,
    halfLifeDays,
    totalRevenueCents,
    totalAttributedCents,
    roundingDriftCents: totalRevenueCents - totalAttributedCents,
    totalConversions: results.length,
    checksumSha256,
    channelBreakdown,
    conversions: results,
    telemetry: {
      maxConcurrency,
      backpressureThreshold,
      peakInFlight,
      effectiveMinConcurrency,
      backpressureEvents,
      processedCount,
      zeroCopyCursorAdvances,
    },
  };
}

export function verifyAttributionBatchChecksum(
  batch: AttributionBatchSummary,
): boolean {
  const expected = sha256Canonical({
    attributionModel: batch.attributionModel,
    windowDays: batch.windowDays,
    halfLifeDays: batch.halfLifeDays,
    totalRevenueCents: batch.totalRevenueCents,
    totalAttributedCents: batch.totalAttributedCents,
    totalConversions: batch.totalConversions,
    channelBreakdown: batch.channelBreakdown,
    conversions: batch.conversions,
  });
  return expected === batch.checksumSha256;
}

function measureLatencyMs(startedAtMs: number): number {
  const elapsed = Date.now() - startedAtMs;
  return elapsed < 0 ? 0 : elapsed;
}

function jsonResponse(
  body: unknown,
  status: number,
  latencyMs: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Latency-Ms": String(latencyMs),
      ...(extraHeaders || {}),
    },
  });
}

async function parseJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; message: string }> {
  try {
    const raw = await req.text();
    if (!raw.trim()) {
      return { ok: false, message: "Request body cannot be empty." };
    }
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false, message: "Malformed JSON request payload." };
  }
}

function extractBodyTenantId(body: unknown): string | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const rec = body as Record<string, unknown>;
  if (typeof rec.workspaceId === "string" && rec.workspaceId.trim()) {
    return rec.workspaceId.trim();
  }
  if (typeof rec.tenantId === "string" && rec.tenantId.trim()) {
    return rec.tenantId.trim();
  }
  return undefined;
}

function extractIdempotencyKey(req: Request): string | null {
  const key = req.headers.get("idempotency-key");
  if (!key) {
    return null;
  }
  const trimmed = key.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 128) : null;
}

function extractStoredTouchpointsPayload(touchpointsJson: unknown): {
  conversions: F02ConversionEventInput[];
  halfLifeDays: number;
  metadata?: Record<string, unknown>;
} {
  if (touchpointsJson && typeof touchpointsJson === "object") {
    const rec = touchpointsJson as Record<string, unknown>;
    const parsedConversions = z
      .array(f02ConversionEventSchema)
      .safeParse(rec.inputConversions);
    const halfLifeDays =
      typeof rec.halfLifeDays === "number" && rec.halfLifeDays > 0
        ? rec.halfLifeDays
        : 7;
    const metadata =
      rec.metadata &&
      typeof rec.metadata === "object" &&
      !Array.isArray(rec.metadata)
        ? (rec.metadata as Record<string, unknown>)
        : undefined;
    return {
      conversions: parsedConversions.success ? parsedConversions.data : [],
      halfLifeDays,
      metadata,
    };
  }
  return { conversions: [], halfLifeDays: 7 };
}

function formatZodIssues(
  error: z.ZodError,
): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export interface F02RouteHandlers {
  GET(req: Request): Promise<Response>;
  POST(req: Request): Promise<Response>;
  PATCH(req: Request): Promise<Response>;
  DELETE(req: Request): Promise<Response>;
}

export function createF02Handlers(
  runtimeProvider: () => R29Batch1Runtime = () => getR29Batch1Runtime(),
): F02RouteHandlers {
  return {
    async GET(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      const requestedTenantId = extractRequestedTenantId(req);

      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      try {
        const url = new URL(req.url);
        const id = (url.searchParams.get("id") || "").trim();
        const streamMode =
          url.searchParams.get("stream") === "1" ||
          (req.headers.get("accept") || "").indexOf("text/event-stream") !== -1;

        if (id) {
          const row = await runtime.repos.f02.findById(principal.tenantId, id);
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Attribution pipeline not found in tenant scope.",
                },
                latencyMs: measureLatencyMs(startedAt),
              },
              404,
              measureLatencyMs(startedAt),
            );
          }

          const auditEntries = await runtime.repos.auditLedger.listByEntity(
            principal.tenantId,
            row.id,
          );
          runtime.circuitBreaker.recordSuccess(principal.tenantId);
          const latencyMs = measureLatencyMs(startedAt);

          if (streamMode) {
            const sse = createSseStream([
              {
                event: "pipeline",
                id: row.id,
                data: {
                  item: row,
                  auditTrailCount: auditEntries.length,
                  latencyMs,
                },
              },
            ]);
            return new Response(sse, {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-store",
                "X-Latency-Ms": String(latencyMs),
              },
            });
          }

          return jsonResponse(
            {
              ok: true,
              featureCode: F02_FEATURE_CODE,
              tenantId: principal.tenantId,
              item: row,
              auditTrailCount: auditEntries.length,
              latencyMs,
            },
            200,
            latencyMs,
          );
        }

        const rawLimit = Number(url.searchParams.get("limit") || "50");
        const limit =
          Number.isInteger(rawLimit) && rawLimit >= 1
            ? Math.min(100, rawLimit)
            : 50;

        const items = await runtime.repos.f02.listByTenant(
          principal.tenantId,
          limit,
        );
        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        const latencyMs = measureLatencyMs(startedAt);

        if (streamMode) {
          const sse = createSseStream(
            items.map((item) => ({
              event: "pipeline",
              id: item.id,
              data: item,
            })),
          );
          return new Response(sse, {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store",
              "X-Latency-Ms": String(latencyMs),
            },
          });
        }

        return jsonResponse(
          {
            ok: true,
            featureCode: F02_FEATURE_CODE,
            tenantId: principal.tenantId,
            count: items.length,
            items,
            latencyMs,
          },
          200,
          latencyMs,
        );
      } catch {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to retrieve attribution pipelines.",
            },
            latencyMs,
          },
          500,
          latencyMs,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      const parsedBody = await parseJsonBody(req);
      if (!parsedBody.ok) {
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: { code: "INVALID_JSON", message: parsedBody.message },
            latencyMs,
          },
          400,
          latencyMs,
        );
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(parsedBody.data),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validation = f02CreateSchema.safeParse(parsedBody.data);
      if (!validation.success) {
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid attribution pipeline creation payload.",
              issues: formatZodIssues(validation.error),
            },
            latencyMs,
          },
          400,
          latencyMs,
        );
      }

      const input = validation.data;
      const idempKey = extractIdempotencyKey(req);
      const idempRouteKey = `POST:${F02_ROUTE_KEY}`;
      const requestHash = sha256Canonical({
        method: "POST",
        tenantId: principal.tenantId,
        input,
      });

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            principal.tenantId,
            idempRouteKey,
            idempKey,
          );
          if (cached) {
            const latencyMs = measureLatencyMs(startedAt);
            if (cached.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message:
                      "Idempotency-Key was already used with a different request payload.",
                  },
                  latencyMs,
                },
                409,
                latencyMs,
              );
            }
            return jsonResponse(
              cached.responseJson,
              cached.responseCode,
              latencyMs,
              {
                "Idempotency-Replayed": "true",
              },
            );
          }
        }

        const batch = await computeStreamingAttributionBatch({
          conversions: input.conversions,
          attributionModel: input.attributionModel,
          windowDays: input.windowDays,
          halfLifeDays: input.halfLifeDays,
          maxConcurrency: input.maxConcurrency,
          backpressureThreshold: input.backpressureThreshold,
        });

        const touchpointsPayload = {
          halfLifeDays: input.halfLifeDays,
          metadata: input.metadata ?? {},
          inputConversions: input.conversions,
          channelBreakdown: batch.channelBreakdown,
          conversions: batch.conversions,
          telemetry: batch.telemetry,
        };

        const created: F02StateRow = await runtime.repos.f02.create({
          tenantId: principal.tenantId,
          pipelineName: input.pipelineName,
          attributionModel: input.attributionModel,
          windowDays: input.windowDays,
          maxConcurrency: input.maxConcurrency,
          backpressureThreshold: input.backpressureThreshold,
          totalRevenueCents: batch.totalRevenueCents,
          totalConversions: batch.totalConversions,
          checksumSha256: batch.checksumSha256,
          touchpointsJson: touchpointsPayload,
          status: input.status,
          version: 1,
          createdBy: principal.actorId,
          updatedBy: principal.actorId,
        });

        const auditEntry = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F02_FEATURE_CODE,
          entityId: created.id,
          actorId: principal.actorId,
          action: "pipeline.created",
          amountCents: batch.totalRevenueCents,
          payload: {
            pipelineName: created.pipelineName,
            attributionModel: created.attributionModel,
            totalConversions: batch.totalConversions,
            checksumSha256: batch.checksumSha256,
            roundingDriftCents: batch.roundingDriftCents,
          },
        });

        const event: CloudEventEnvelope<F02CloudEventData> =
          buildCloudEventEnvelope({
            type: F02_CLOUD_EVENT_TYPE,
            source: F02_CLOUD_EVENT_SOURCE,
            subject: `tenant/${principal.tenantId}/pipeline/${created.id}`,
            tenantId: principal.tenantId,
            data: {
              action: "pipeline.created",
              pipelineId: created.id,
              pipelineName: created.pipelineName,
              attributionModel: created.attributionModel,
              totalRevenueCents: created.totalRevenueCents,
              totalConversions: created.totalConversions,
              checksumSha256: created.checksumSha256,
              version: created.version,
              auditEntryHash: auditEntry.entryHash,
            },
            signingSecret: runtime.signingSecret,
          });

        const latencyMs = measureLatencyMs(startedAt);
        const responseBody = {
          ok: true,
          featureCode: F02_FEATURE_CODE,
          tenantId: principal.tenantId,
          item: created,
          attribution: batch,
          auditEntryHash: auditEntry.entryHash,
          event,
          latencyMs,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: idempRouteKey,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 201, latencyMs);
      } catch {
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to create attribution pipeline.",
            },
            latencyMs,
          },
          500,
          latencyMs,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      const parsedBody = await parseJsonBody(req);
      if (!parsedBody.ok) {
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: { code: "INVALID_JSON", message: parsedBody.message },
            latencyMs,
          },
          400,
          latencyMs,
        );
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(parsedBody.data),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validation = f02UpdateSchema.safeParse(parsedBody.data);
      if (!validation.success) {
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid attribution pipeline update payload.",
              issues: formatZodIssues(validation.error),
            },
            latencyMs,
          },
          400,
          latencyMs,
        );
      }

      const input = validation.data;
      const idempKey = extractIdempotencyKey(req);
      const idempRouteKey = `PATCH:${F02_ROUTE_KEY}`;
      const requestHash = sha256Canonical({
        method: "PATCH",
        tenantId: principal.tenantId,
        input,
      });

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            principal.tenantId,
            idempRouteKey,
            idempKey,
          );
          if (cached) {
            const latencyMs = measureLatencyMs(startedAt);
            if (cached.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message:
                      "Idempotency-Key was already used with a different request payload.",
                  },
                  latencyMs,
                },
                409,
                latencyMs,
              );
            }
            return jsonResponse(
              cached.responseJson,
              cached.responseCode,
              latencyMs,
              {
                "Idempotency-Replayed": "true",
              },
            );
          }
        }

        const existing = await runtime.repos.f02.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          throw new EntityNotFoundError();
        }
        if (existing.version !== input.expectedVersion) {
          throw new OptimisticLockConflictError(
            `Version conflict: expected ${input.expectedVersion}, actual ${existing.version}.`,
          );
        }

        const stored = extractStoredTouchpointsPayload(
          existing.touchpointsJson,
        );
        const nextModel = (input.attributionModel ??
          existing.attributionModel) as AttributionModel;
        const nextWindowDays = input.windowDays ?? existing.windowDays;
        const nextMaxConcurrency =
          input.maxConcurrency ?? existing.maxConcurrency;
        const nextBackpressureThreshold =
          input.backpressureThreshold ?? existing.backpressureThreshold;
        const nextHalfLifeDays = input.halfLifeDays ?? stored.halfLifeDays;
        const nextConversions = input.conversions ?? stored.conversions;
        const nextMetadata = input.metadata ?? stored.metadata ?? {};

        const batch = await computeStreamingAttributionBatch({
          conversions: nextConversions,
          attributionModel: nextModel,
          windowDays: nextWindowDays,
          halfLifeDays: nextHalfLifeDays,
          maxConcurrency: nextMaxConcurrency,
          backpressureThreshold: nextBackpressureThreshold,
        });

        const updated = await runtime.repos.f02.updateOptimistic({
          tenantId: principal.tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            pipelineName: input.pipelineName ?? existing.pipelineName,
            attributionModel: nextModel,
            windowDays: nextWindowDays,
            maxConcurrency: nextMaxConcurrency,
            backpressureThreshold: nextBackpressureThreshold,
            totalRevenueCents: batch.totalRevenueCents,
            totalConversions: batch.totalConversions,
            checksumSha256: batch.checksumSha256,
            touchpointsJson: {
              halfLifeDays: nextHalfLifeDays,
              metadata: nextMetadata,
              inputConversions: nextConversions,
              channelBreakdown: batch.channelBreakdown,
              conversions: batch.conversions,
              telemetry: batch.telemetry,
            },
            status: input.status ?? existing.status,
            updatedBy: principal.actorId,
          },
        });

        const auditEntry = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F02_FEATURE_CODE,
          entityId: updated.id,
          actorId: principal.actorId,
          action: "pipeline.updated",
          amountCents: batch.totalRevenueCents,
          payload: {
            expectedVersion: input.expectedVersion,
            newVersion: updated.version,
            attributionModel: updated.attributionModel,
            totalConversions: batch.totalConversions,
            checksumSha256: batch.checksumSha256,
            roundingDriftCents: batch.roundingDriftCents,
          },
        });

        const event: CloudEventEnvelope<F02CloudEventData> =
          buildCloudEventEnvelope({
            type: F02_CLOUD_EVENT_TYPE,
            source: F02_CLOUD_EVENT_SOURCE,
            subject: `tenant/${principal.tenantId}/pipeline/${updated.id}`,
            tenantId: principal.tenantId,
            data: {
              action: "pipeline.updated",
              pipelineId: updated.id,
              pipelineName: updated.pipelineName,
              attributionModel: updated.attributionModel,
              totalRevenueCents: updated.totalRevenueCents,
              totalConversions: updated.totalConversions,
              checksumSha256: updated.checksumSha256,
              version: updated.version,
              auditEntryHash: auditEntry.entryHash,
            },
            signingSecret: runtime.signingSecret,
          });

        const latencyMs = measureLatencyMs(startedAt);
        const responseBody = {
          ok: true,
          featureCode: F02_FEATURE_CODE,
          tenantId: principal.tenantId,
          item: updated,
          attribution: batch,
          auditEntryHash: auditEntry.entryHash,
          event,
          latencyMs,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: idempRouteKey,
            idempKey,
            requestHash,
            responseCode: 200,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 200, latencyMs);
      } catch (err) {
        const latencyMs = measureLatencyMs(startedAt);
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: err.message,
              },
              latencyMs,
            },
            409,
            latencyMs,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: err.message,
              },
              latencyMs,
            },
            404,
            latencyMs,
          );
        }
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to update attribution pipeline.",
            },
            latencyMs,
          },
          500,
          latencyMs,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      const url = new URL(req.url);
      const queryId = (url.searchParams.get("id") || "").trim();
      const queryExpectedVersionRaw = url.searchParams.get("expectedVersion");

      let rawPayload: unknown;
      const bodyText = await req.text();
      if (bodyText.trim().length > 0) {
        try {
          rawPayload = JSON.parse(bodyText);
        } catch {
          const latencyMs = measureLatencyMs(startedAt);
          return jsonResponse(
            {
              error: {
                code: "INVALID_JSON",
                message: "Malformed JSON request payload.",
              },
              latencyMs,
            },
            400,
            latencyMs,
          );
        }
      } else {
        rawPayload = {
          id: queryId,
          expectedVersion:
            queryExpectedVersionRaw !== null && queryExpectedVersionRaw !== ""
              ? Number(queryExpectedVersionRaw)
              : undefined,
        };
      }

      const requestedTenantId = extractRequestedTenantId(
        req,
        extractBodyTenantId(rawPayload),
      );
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const { principal } = auth;
      const validation = f02DeleteSchema.safeParse(rawPayload);
      if (!validation.success) {
        const latencyMs = measureLatencyMs(startedAt);
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid attribution pipeline deletion payload.",
              issues: formatZodIssues(validation.error),
            },
            latencyMs,
          },
          400,
          latencyMs,
        );
      }

      const input = validation.data;
      const idempKey = extractIdempotencyKey(req);
      const idempRouteKey = `DELETE:${F02_ROUTE_KEY}`;
      const requestHash = sha256Canonical({
        method: "DELETE",
        tenantId: principal.tenantId,
        input,
      });

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            principal.tenantId,
            idempRouteKey,
            idempKey,
          );
          if (cached) {
            const latencyMs = measureLatencyMs(startedAt);
            if (cached.requestHash !== requestHash) {
              return jsonResponse(
                {
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message:
                      "Idempotency-Key was already used with a different request payload.",
                  },
                  latencyMs,
                },
                409,
                latencyMs,
              );
            }
            return jsonResponse(
              cached.responseJson,
              cached.responseCode,
              latencyMs,
              {
                "Idempotency-Replayed": "true",
              },
            );
          }
        }

        const existing = await runtime.repos.f02.findById(
          principal.tenantId,
          input.id,
        );
        if (!existing) {
          throw new EntityNotFoundError();
        }
        if (
          input.expectedVersion !== undefined &&
          existing.version !== input.expectedVersion
        ) {
          throw new OptimisticLockConflictError(
            `Version conflict: expected ${input.expectedVersion}, actual ${existing.version}.`,
          );
        }

        const deleted = await runtime.repos.f02.deleteById(
          principal.tenantId,
          input.id,
        );
        if (!deleted) {
          throw new EntityNotFoundError();
        }

        const auditEntry = await runtime.repos.auditLedger.append({
          tenantId: principal.tenantId,
          featureCode: F02_FEATURE_CODE,
          entityId: existing.id,
          actorId: principal.actorId,
          action: "pipeline.deleted",
          amountCents: existing.totalRevenueCents,
          payload: {
            pipelineName: existing.pipelineName,
            deletedVersion: existing.version,
            checksumSha256: existing.checksumSha256,
          },
        });

        const event: CloudEventEnvelope<F02CloudEventData> =
          buildCloudEventEnvelope({
            type: F02_CLOUD_EVENT_TYPE,
            source: F02_CLOUD_EVENT_SOURCE,
            subject: `tenant/${principal.tenantId}/pipeline/${existing.id}`,
            tenantId: principal.tenantId,
            data: {
              action: "pipeline.deleted",
              pipelineId: existing.id,
              pipelineName: existing.pipelineName,
              attributionModel: existing.attributionModel,
              totalRevenueCents: existing.totalRevenueCents,
              totalConversions: existing.totalConversions,
              checksumSha256: existing.checksumSha256,
              version: existing.version,
              auditEntryHash: auditEntry.entryHash,
            },
            signingSecret: runtime.signingSecret,
          });

        const latencyMs = measureLatencyMs(startedAt);
        const responseBody = {
          ok: true,
          featureCode: F02_FEATURE_CODE,
          tenantId: principal.tenantId,
          deletedId: existing.id,
          auditEntryHash: auditEntry.entryHash,
          event,
          latencyMs,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: principal.tenantId,
            routeKey: idempRouteKey,
            idempKey,
            requestHash,
            responseCode: 200,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(principal.tenantId);
        return jsonResponse(responseBody, 200, latencyMs);
      } catch (err) {
        const latencyMs = measureLatencyMs(startedAt);
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: err.message,
              },
              latencyMs,
            },
            409,
            latencyMs,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: err.message,
              },
              latencyMs,
            },
            404,
            latencyMs,
          );
        }
        runtime.circuitBreaker.recordFailure(principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to delete attribution pipeline.",
            },
            latencyMs,
          },
          500,
          latencyMs,
        );
      }
    },
  };
}
