import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch6Request,
  extractBatch6TenantId,
  getR29Batch6Runtime,
  type R29Batch6Runtime,
} from "@/lib/r29/batch6/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F29_FEATURE_CODE = "R29-F29";
export const F29_ROUTE_KEY =
  "/api/v2/bitlishortener/r02-multilingual-tts-r10-voice-command-mode";
export const F29_EVENT_TYPE =
  "com.meridian.r29.r02_multilingual_tts_r10_voice_command_mode.v1";
export const F29_TTFA_BUDGET_MS = 220;

export const f29CodecSchema = z.enum(["opus", "pcm_s16le", "aac", "flac"]);

export const f29CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  sessionKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  locale: z.string().min(2).max(32),
  codec: f29CodecSchema.default("opus"),
  sampleRateHz: z.number().int().min(8000).max(48000).default(24000),
  text: z.string().min(1).max(8000),
  vadEnabled: z.boolean().default(true),
  rmsEnergyDb: z.number().finite().min(-120).max(12).optional(),
  silenceMs: z.number().int().min(0).max(60000).optional(),
  thresholdDb: z.number().finite().min(-120).max(0).optional(),
  hangoverMs: z.number().int().min(0).max(5000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f29UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  locale: z.string().min(2).max(32).optional(),
  codec: f29CodecSchema.optional(),
  sampleRateHz: z.number().int().min(8000).max(48000).optional(),
  text: z.string().min(1).max(8000).optional(),
  vadEnabled: z.boolean().optional(),
  status: z.enum(["active", "paused", "closed"]).optional(),
  rmsEnergyDb: z.number().finite().min(-120).max(12).optional(),
  silenceMs: z.number().int().min(0).max(60000).optional(),
  thresholdDb: z.number().finite().min(-120).max(0).optional(),
  hangoverMs: z.number().int().min(0).max(5000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f29DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export interface AudioChunkEntry {
  index: number;
  text: string;
  charLength: number;
  estimatedDurationMs: number;
}

export interface AudioChunkPlan {
  locale: string;
  codec: string;
  sampleRateHz: number;
  chunks: AudioChunkEntry[];
  chunkCount: number;
  totalChars: number;
  estimatedDurationMs: number;
  estimatedTtfaMs: number;
  ttfaBudgetMs: number;
  withinTtfaBudget: boolean;
  digestSha256: string;
}

const CODEC_OVERHEAD_MS: Record<string, number> = {
  opus: 18,
  pcm_s16le: 10,
  aac: 32,
  flac: 44,
};

function splitTextDeterministically(
  rawText: string,
  firstChunkMax = 40,
  defaultChunkMax = 80,
): string[] {
  const normalized = rawText.trim().replace(/\s+/g, " ");
  if (!normalized) return [];

  const tokens = normalized.split(" ");
  const chunks: string[] = [];
  let current = "";

  for (const token of tokens) {
    const limit = chunks.length === 0 ? firstChunkMax : defaultChunkMax;
    if (!current) {
      if (token.length <= limit) {
        current = token;
      } else {
        for (let i = 0; i < token.length; i += limit) {
          chunks.push(token.slice(i, i + limit));
        }
      }
      continue;
    }

    const candidate = `${current} ${token}`;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      chunks.push(current);
      if (token.length <= defaultChunkMax) {
        current = token;
      } else {
        for (let i = 0; i < token.length; i += defaultChunkMax) {
          chunks.push(token.slice(i, i + defaultChunkMax));
        }
        current = "";
      }
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

export function computeAudioChunkPlan(params: {
  text: string;
  locale: string;
  codec: string;
  sampleRateHz: number;
}): AudioChunkPlan {
  const locale = params.locale.trim().toLowerCase();
  const codec = params.codec.trim().toLowerCase();
  const sampleRateHz = Math.max(
    8000,
    Math.min(48000, Math.round(params.sampleRateHz)),
  );
  const normalizedText = params.text.trim().replace(/\s+/g, " ");

  const rawChunks = splitTextDeterministically(normalizedText);
  const charsPerSecond = 15;
  const chunks: AudioChunkEntry[] = rawChunks.map((chunkText, index) => ({
    index,
    text: chunkText,
    charLength: chunkText.length,
    estimatedDurationMs: Math.max(
      120,
      Math.round((chunkText.length / charsPerSecond) * 1000),
    ),
  }));

  const firstChunkChars = chunks[0]?.charLength ?? 0;
  const codecOverhead = CODEC_OVERHEAD_MS[codec] ?? 28;
  const sampleRateFactor =
    sampleRateHz >= 44100 ? 18 : sampleRateHz >= 24000 ? 10 : 6;
  const estimatedTtfaMs = Math.round(
    45 + codecOverhead + sampleRateFactor + firstChunkChars * 1.4,
  );
  const estimatedDurationMs = chunks.reduce(
    (sum, chunk) => sum + chunk.estimatedDurationMs,
    0,
  );

  const digestSha256 = createHash("sha256")
    .update(
      JSON.stringify({
        text: normalizedText,
        locale,
        codec,
        sampleRateHz,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    locale,
    codec,
    sampleRateHz,
    chunks,
    chunkCount: chunks.length,
    totalChars: normalizedText.length,
    estimatedDurationMs,
    estimatedTtfaMs,
    ttfaBudgetMs: F29_TTFA_BUDGET_MS,
    withinTtfaBudget: estimatedTtfaMs < F29_TTFA_BUDGET_MS,
    digestSha256,
  };
}

export function signVoiceSessionToken(params: {
  tenantId: string;
  sessionKey: string;
  locale: string;
  signingSecret: string;
}): string {
  if (!params.signingSecret || params.signingSecret.length < 16) {
    throw new Error(
      "Voice session signing secret must be at least 16 characters.",
    );
  }
  const payload = JSON.stringify({
    tenantId: params.tenantId,
    sessionKey: params.sessionKey,
    locale: params.locale.trim().toLowerCase(),
  });
  const encodedPayload = Buffer.from(payload, "utf8").toString("base64url");
  const signature = createHmac("sha256", params.signingSecret)
    .update(encodedPayload, "utf8")
    .digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export interface VadEndpointDecision {
  state: "speech" | "hangover" | "endpoint";
  speechDetected: boolean;
  hangoverActive: boolean;
  endpointDetected: boolean;
  confidence: number;
  rmsEnergyDb: number;
  silenceMs: number;
  thresholdDb: number;
  hangoverMs: number;
}

export function evaluateVadEndpoint(params: {
  rmsEnergyDb: number;
  silenceMs: number;
  thresholdDb: number;
  hangoverMs: number;
}): VadEndpointDecision {
  const speechDetected = params.rmsEnergyDb >= params.thresholdDb;
  const hangoverActive =
    !speechDetected && params.silenceMs < params.hangoverMs;
  const endpointDetected =
    !speechDetected && params.silenceMs >= params.hangoverMs;
  const state: VadEndpointDecision["state"] = speechDetected
    ? "speech"
    : hangoverActive
      ? "hangover"
      : "endpoint";

  const marginDb = params.rmsEnergyDb - params.thresholdDb;
  const rawConfidence = speechDetected
    ? 0.65 + Math.min(0.35, Math.max(0, marginDb / 24))
    : endpointDetected
      ? 0.7 +
        Math.min(
          0.3,
          Math.max(
            0,
            (params.silenceMs - params.hangoverMs) /
              Math.max(1, params.hangoverMs),
          ),
        )
      : 0.55;

  return {
    state,
    speechDetected,
    hangoverActive,
    endpointDetected,
    confidence: Number(rawConfidence.toFixed(4)),
    rmsEnergyDb: params.rmsEnergyDb,
    silenceMs: params.silenceMs,
    thresholdDb: params.thresholdDb,
    hangoverMs: params.hangoverMs,
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function parseLimit(url: URL): number | undefined {
  const raw = url.searchParams.get("limit");
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.min(parsed, 100);
}

export function createF29Handlers(
  runtimeOverrides?: Partial<R29Batch6Runtime>,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getR29Batch6Runtime(runtimeOverrides);
      const url = new URL(req.url);
      const requestedTenantId = extractBatch6TenantId(req);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const id = url.searchParams.get("id")?.trim() || "";

      try {
        if (id) {
          const item = await runtime.repos.f29Audio.findById(tenantId, id);
          if (!item) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Voice session not found for tenant.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(tenantId);
          return jsonResponse(
            { feature: F29_FEATURE_CODE, tenantId, item },
            200,
          );
        }

        const rows = await runtime.repos.f29Audio.listByTenant(
          tenantId,
          parseLimit(url),
        );
        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F29_FEATURE_CODE,
            tenantId,
            items: rows,
            count: rows.length,
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to read voice sessions.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = getR29Batch6Runtime(runtimeOverrides);
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f29CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F29 voice session payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey =
        req.headers.get("idempotency-key")?.trim() || undefined;

      try {
        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F29_ROUTE_KEY,
            idempotencyKey,
          );
          if (existing) {
            return jsonResponse(
              {
                ...(existing.responseJson as Record<string, unknown>),
                idempotentReplay: true,
              },
              existing.responseCode,
            );
          }
        }

        const chunkPlan = computeAudioChunkPlan({
          text: input.text,
          locale: input.locale,
          codec: input.codec,
          sampleRateHz: input.sampleRateHz,
        });
        const sessionToken = signVoiceSessionToken({
          tenantId,
          sessionKey: input.sessionKey,
          locale: chunkPlan.locale,
          signingSecret: runtime.signingSecret,
        });
        const vadDecision =
          input.vadEnabled &&
          input.rmsEnergyDb !== undefined &&
          input.silenceMs !== undefined
            ? evaluateVadEndpoint({
                rmsEnergyDb: input.rmsEnergyDb,
                silenceMs: input.silenceMs,
                thresholdDb: input.thresholdDb ?? -42,
                hangoverMs: input.hangoverMs ?? 350,
              })
            : null;

        const auditChecksum = sha256Canonical({
          sessionKey: input.sessionKey,
          locale: chunkPlan.locale,
          codec: chunkPlan.codec,
          sampleRateHz: chunkPlan.sampleRateHz,
          vadEnabled: input.vadEnabled,
          digestSha256: chunkPlan.digestSha256,
        });

        const payloadJson = {
          text: input.text,
          chunkPlan,
          sessionToken,
          vadDecision,
          metadata: input.metadata ?? {},
        };

        const created = await runtime.repos.f29Audio.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          sessionKey: input.sessionKey,
          locale: chunkPlan.locale,
          codec: chunkPlan.codec,
          vadEnabled: input.vadEnabled,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F29_EVENT_TYPE,
          source: F29_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            sessionKey: created.sessionKey,
            locale: created.locale,
            codec: created.codec,
            vadEnabled: created.vadEnabled,
            estimatedTtfaMs: chunkPlan.estimatedTtfaMs,
            withinTtfaBudget: chunkPlan.withinTtfaBudget,
            digestSha256: chunkPlan.digestSha256,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F29_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "voice_session.create",
          payload: {
            sessionKey: created.sessionKey,
            locale: created.locale,
            codec: created.codec,
            vadEnabled: created.vadEnabled,
            auditChecksum,
          },
        });

        const responseBody = {
          feature: F29_FEATURE_CODE,
          tenantId,
          item: created,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F29_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: auditChecksum,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responseBody, 201);
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to create voice session.",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = getR29Batch6Runtime(runtimeOverrides);
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f29UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F29 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f29Audio.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Voice session not found for tenant.",
              },
            },
            404,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const currentPlan =
          currentPayload.chunkPlan &&
          typeof currentPayload.chunkPlan === "object"
            ? (currentPayload.chunkPlan as Partial<AudioChunkPlan>)
            : {};

        const nextLocale = input.locale ?? current.locale;
        const nextCodec = input.codec ?? current.codec;
        const nextSampleRateHz =
          input.sampleRateHz ?? currentPlan.sampleRateHz ?? 24000;
        const nextText =
          input.text ??
          (typeof currentPayload.text === "string" ? currentPayload.text : "");
        const nextVadEnabled = input.vadEnabled ?? current.vadEnabled;

        const chunkPlan = nextText
          ? computeAudioChunkPlan({
              text: nextText,
              locale: nextLocale,
              codec: nextCodec,
              sampleRateHz: nextSampleRateHz,
            })
          : currentPayload.chunkPlan;

        const sessionToken = signVoiceSessionToken({
          tenantId,
          sessionKey: current.sessionKey,
          locale: nextLocale,
          signingSecret: runtime.signingSecret,
        });

        const vadDecision =
          nextVadEnabled &&
          input.rmsEnergyDb !== undefined &&
          input.silenceMs !== undefined
            ? evaluateVadEndpoint({
                rmsEnergyDb: input.rmsEnergyDb,
                silenceMs: input.silenceMs,
                thresholdDb: input.thresholdDb ?? -42,
                hangoverMs: input.hangoverMs ?? 350,
              })
            : (currentPayload.vadDecision ?? null);

        const auditChecksum = sha256Canonical({
          sessionKey: current.sessionKey,
          locale: nextLocale.trim().toLowerCase(),
          codec: nextCodec.trim().toLowerCase(),
          sampleRateHz: nextSampleRateHz,
          vadEnabled: nextVadEnabled,
          digestSha256:
            chunkPlan &&
            typeof chunkPlan === "object" &&
            "digestSha256" in chunkPlan
              ? (chunkPlan as AudioChunkPlan).digestSha256
              : current.auditChecksum,
        });

        const updated = await runtime.repos.f29Audio.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            locale: nextLocale.trim().toLowerCase(),
            codec: nextCodec.trim().toLowerCase(),
            vadEnabled: nextVadEnabled,
            status: input.status ?? current.status,
            payloadJson: {
              ...currentPayload,
              text: nextText,
              chunkPlan,
              sessionToken,
              vadDecision,
              metadata: input.metadata ?? currentPayload.metadata ?? {},
            },
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        if (!updated) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "Optimistic lock conflict: expectedVersion mismatch.",
              },
            },
            409,
          );
        }

        const event = buildCloudEventEnvelope({
          type: F29_EVENT_TYPE,
          source: F29_ROUTE_KEY,
          tenantId,
          subject: updated.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: updated.id,
            sessionKey: updated.sessionKey,
            locale: updated.locale,
            codec: updated.codec,
            vadEnabled: updated.vadEnabled,
            status: updated.status,
            version: updated.version,
            auditChecksum,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F29_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "voice_session.update",
          payload: {
            locale: updated.locale,
            codec: updated.codec,
            vadEnabled: updated.vadEnabled,
            status: updated.status,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F29_FEATURE_CODE, tenantId, item: updated, event },
          200,
        );
      } catch (error) {
        if (error instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: error.message,
              },
            },
            409,
          );
        }
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to update voice session.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getR29Batch6Runtime(runtimeOverrides);
      const url = new URL(req.url);
      let rawBody: unknown = null;
      const queryId = url.searchParams.get("id")?.trim() || "";
      const queryTenantId = extractBatch6TenantId(req);

      if (!queryId || !queryTenantId) {
        try {
          rawBody = await req.json();
        } catch {
          rawBody = null;
        }
      }

      const candidate =
        rawBody && typeof rawBody === "object"
          ? {
              workspaceId:
                queryTenantId ||
                String((rawBody as Record<string, unknown>).workspaceId ?? ""),
              id:
                queryId ||
                String((rawBody as Record<string, unknown>).id ?? ""),
            }
          : { workspaceId: queryTenantId, id: queryId };

      const parsed = f29DeleteSchema.safeParse(candidate);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Valid 'workspaceId' and 'id' are required.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f29Audio.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Voice session not found for tenant.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F29_FEATURE_CODE,
          entityId: input.id,
          actorId: auth.principal.actorId,
          action: "voice_session.delete",
          payload: { id: input.id },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F29_FEATURE_CODE, deleted: true, id: input.id },
          200,
        );
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete voice session.",
            },
          },
          500,
        );
      }
    },
  };
}
