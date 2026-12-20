import { createHmac } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch5Request,
  extractBatch5TenantId,
  getR29Batch5Runtime,
  type R29Batch5Runtime,
} from "@/lib/r29/batch5/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F25_FEATURE_CODE = "R29-F25";
export const F25_ROUTE_KEY =
  "/api/v2/bitlishortener/r16-feature-flags-controlled-rollout-sdk";
export const F25_EVENT_TYPE =
  "com.meridian.r29.r16_feature_flags_controlled_rollout_sdk.v1";

export const f25CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  flagKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  rolloutPct: z.number().int().min(0).max(100).default(0),
  killSwitch: z.boolean().default(false),
  allowList: z.array(z.string().min(1).max(128)).max(500).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f25UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  rolloutPct: z.number().int().min(0).max(100).optional(),
  killSwitch: z.boolean().optional(),
  allowList: z.array(z.string().min(1).max(128)).max(500).optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export function computeRolloutBucket(params: {
  tenantId: string;
  flagKey: string;
  subjectKey: string;
  signingSecret: string;
}): number {
  const digest = createHmac("sha256", params.signingSecret)
    .update(`${params.tenantId}:${params.flagKey}:${params.subjectKey}`)
    .digest();
  const value = digest.readUInt32BE(0);
  return value % 100;
}

export function evaluateFeatureFlag(params: {
  tenantId: string;
  flagKey: string;
  subjectKey: string;
  rolloutPct: number;
  killSwitch: boolean;
  allowList?: string[];
  signingSecret: string;
}): { enabled: boolean; reason: string; bucket: number } {
  if (params.killSwitch) {
    return { enabled: false, reason: "kill_switch_active", bucket: -1 };
  }
  if (params.allowList && params.allowList.includes(params.subjectKey)) {
    return { enabled: true, reason: "allow_list_match", bucket: -1 };
  }
  const bucket = computeRolloutBucket(params);
  const enabled = bucket < params.rolloutPct;
  return {
    enabled,
    reason: enabled
      ? "percentage_rollout_match"
      : "percentage_rollout_excluded",
    bucket,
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

export function createF25Handlers(
  getRuntime: () => R29Batch5Runtime = getR29Batch5Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f25Flags.listByTenant(
          auth.principal.tenantId,
        );
        const evalFlagKey = url.searchParams.get("evaluateFlag")?.trim();
        const subjectKey = url.searchParams.get("subjectKey")?.trim();
        let evaluation: {
          flagKey: string;
          enabled: boolean;
          reason: string;
          bucket: number;
        } | null = null;

        if (evalFlagKey && subjectKey) {
          const target = rows.find((r) => r.flagKey === evalFlagKey);
          if (target) {
            const payload =
              target.payloadJson && typeof target.payloadJson === "object"
                ? (target.payloadJson as Record<string, unknown>)
                : {};
            const res = evaluateFeatureFlag({
              tenantId: auth.principal.tenantId,
              flagKey: target.flagKey,
              subjectKey,
              rolloutPct: target.rolloutPct,
              killSwitch: target.killSwitch || target.status !== "active",
              allowList: Array.isArray(payload.allowList)
                ? (payload.allowList as string[])
                : [],
              signingSecret: runtime.signingSecret,
            });
            evaluation = { flagKey: target.flagKey, ...res };
          }
        }

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F25_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows,
            count: rows.length,
            ...(evaluation ? { evaluation } : {}),
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to list feature flags.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f25CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F25 feature flag payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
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
            F25_ROUTE_KEY,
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

        const auditChecksum = sha256Canonical({
          feature: F25_FEATURE_CODE,
          tenantId,
          flagKey: input.flagKey,
          rolloutPct: input.rolloutPct,
          killSwitch: input.killSwitch,
        });

        const created = await runtime.repos.f25Flags.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          flagKey: input.flagKey,
          rolloutPct: input.rolloutPct,
          killSwitch: input.killSwitch,
          status: "active",
          payloadJson: {
            allowList: input.allowList ?? [],
            metadata: input.metadata ?? {},
          },
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F25_EVENT_TYPE,
          source: F25_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            flagKey: created.flagKey,
            rolloutPct: created.rolloutPct,
            killSwitch: created.killSwitch,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F25_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "flag.create",
          payload: {
            flagKey: created.flagKey,
            rolloutPct: created.rolloutPct,
            killSwitch: created.killSwitch,
          },
        });

        const responseBody = {
          feature: F25_FEATURE_CODE,
          tenantId,
          item: created,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F25_ROUTE_KEY,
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
                  : "Failed to create feature flag.",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f25UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F25 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f25Flags.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Feature flag not found for tenant.",
              },
            },
            404,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const nextRolloutPct = input.rolloutPct ?? current.rolloutPct;
        const nextKillSwitch = input.killSwitch ?? current.killSwitch;
        const nextStatus = input.status ?? current.status;
        const auditChecksum = sha256Canonical({
          feature: F25_FEATURE_CODE,
          tenantId,
          flagKey: current.flagKey,
          rolloutPct: nextRolloutPct,
          killSwitch: nextKillSwitch,
          status: nextStatus,
        });

        const updated = await runtime.repos.f25Flags.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            rolloutPct: nextRolloutPct,
            killSwitch: nextKillSwitch,
            status: nextStatus,
            payloadJson: {
              ...currentPayload,
              allowList: input.allowList ?? currentPayload.allowList ?? [],
              metadata: input.metadata ?? currentPayload.metadata ?? {},
            },
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F25_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "flag.update",
          payload: {
            flagKey: updated.flagKey,
            rolloutPct: updated.rolloutPct,
            killSwitch: updated.killSwitch,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F25_FEATURE_CODE, tenantId, item: updated },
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
                  : "Failed to update feature flag.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;
      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Query parameter 'id' is required.",
            },
          },
          400,
        );
      }

      try {
        await runtime.repos.f25Flags.deleteById(auth.principal.tenantId, id);
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F25_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "flag.delete",
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F25_FEATURE_CODE, deleted: true, id },
          200,
        );
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete feature flag.",
            },
          },
          500,
        );
      }
    },
  };
}
