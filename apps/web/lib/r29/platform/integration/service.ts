import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch8Request,
  extractBatch8TenantId,
  getR29Batch8Runtime,
  type R29Batch8Runtime,
} from "@/lib/r29/batch8/composition-root";
import type { F40PlatformBindingRow } from "@/lib/r29/batch8/prisma-repositories";

export const F40_FEATURE_CODE = "R29-F40";
export const F40_ROUTE_KEY =
  "/api/v2/bitlishortener/final-platform-integration-p1-meridian-revenue-os";
export const F40_CLOUD_EVENT_TYPE =
  "com.meridian.r29.final_platform_integration_p1_meridian_revenue_o.v1";
export const F40_FALLBACK_SLA_MS = 500;
export const F40_EVENT_HOP_SLA_MS = 25;

export const f40CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  bindingKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  platformId: z.enum(["P1", "P2", "P5"]).default("P1"),
  bindingStatus: z
    .enum(["standalone", "bound", "degraded"])
    .default("standalone"),
  fallbackTimeoutMs: z.number().int().min(50).max(5000).default(500),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f40UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  bindingStatus: z.enum(["standalone", "bound", "degraded"]).optional(),
  fallbackTimeoutMs: z.number().int().min(50).max(5000).optional(),
  status: z.enum(["active", "suspended", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f40DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Canonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function issueZedRebacToken(params: {
  tenantId: string;
  platformId: string;
  bindingKey: string;
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    plat: params.platformId,
    key: params.bindingKey,
    sdk: "contracts.platform.sdk.p1_p8.v1",
    iat: Math.floor(Date.now() / 1000),
  };
  const encoded = Buffer.from(canonicalJson(payload), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", params.signingSecret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyZedRebacToken(
  token: string,
  signingSecret: string,
): { valid: boolean; payload: Record<string, unknown> | null } {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, payload: null };
  }
  const expected = createHmac("sha256", signingSecret)
    .update(parts[0])
    .digest();
  const actual = Buffer.from(parts[1], "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { valid: false, payload: null };
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, payload: null };
  }
}

export function evaluateStandaloneFallback(params: {
  peerAvailable: boolean;
  fallbackTimeoutMs: number;
}): {
  mode: "bound" | "standalone";
  reasonCode: "PEER_HEALTHY" | "OWNxx_PROVIDER_UNAVAILABLE";
  withinFallbackSla: boolean;
  standaloneGuaranteed: true;
} {
  const withinFallbackSla = params.fallbackTimeoutMs <= F40_FALLBACK_SLA_MS;
  if (!params.peerAvailable) {
    return {
      mode: "standalone",
      reasonCode: "OWNxx_PROVIDER_UNAVAILABLE",
      withinFallbackSla,
      standaloneGuaranteed: true,
    };
  }
  return {
    mode: "bound",
    reasonCode: "PEER_HEALTHY",
    withinFallbackSla,
    standaloneGuaranteed: true,
  };
}

function serializeF40(row: F40PlatformBindingRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    bindingKey: row.bindingKey,
    platformId: row.platformId,
    bindingStatus: row.bindingStatus,
    zedToken: row.zedToken,
    status: row.status,
    fallbackTimeoutMs:
      typeof payload.fallbackTimeoutMs === "number"
        ? payload.fallbackTimeoutMs
        : F40_FALLBACK_SLA_MS,
    standaloneGuaranteed: true,
    metadata: payload.metadata ?? {},
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildCloudEvent(params: {
  tenantId: string;
  action: string;
  entityId: string;
  data: Record<string, unknown>;
}) {
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: F40_ROUTE_KEY,
    type: F40_CLOUD_EVENT_TYPE,
    time: new Date().toISOString(),
    tenantid: params.tenantId,
    action: params.action,
    subject: params.entityId,
    data: params.data,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF40Handlers(
  runtimeOverrides?: Partial<R29Batch8Runtime>,
) {
  const getRuntime = () => getR29Batch8Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch8TenantId(req);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const url = new URL(req.url);
        const id = url.searchParams.get("id");
        if (id) {
          const row = await runtime.repos.f40Platform.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Platform integration binding not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF40(row) });
        }

        const rows = await runtime.repos.f40Platform.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF40),
          count: rows.length,
        });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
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

      const parsed = f40CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid platform integration binding payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch8TenantId(req, input.workspaceId);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            tenantId,
            F40_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const zedToken = issueZedRebacToken({
          tenantId,
          platformId: input.platformId,
          bindingKey: input.bindingKey,
          signingSecret: runtime.signingSecret,
        });
        const fallback = evaluateStandaloneFallback({
          peerAvailable: input.bindingStatus === "bound",
          fallbackTimeoutMs: input.fallbackTimeoutMs,
        });
        const payloadJson = {
          fallbackTimeoutMs: input.fallbackTimeoutMs,
          fallback,
          participatingRepos: ["R12", "R18", "R20", "R21", "R22", "R26", "R29"],
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F40_FEATURE_CODE,
          tenantId,
          bindingKey: input.bindingKey,
          platformId: input.platformId,
          bindingStatus: input.bindingStatus,
        });

        const created = await runtime.repos.f40Platform.create({
          tenantId,
          idempotencyKey: idempKey,
          bindingKey: input.bindingKey,
          platformId: input.platformId,
          bindingStatus: input.bindingStatus,
          zedToken,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F40_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            bindingKey: input.bindingKey,
            platformId: input.platformId,
            bindingStatus: input.bindingStatus,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF40(created),
          fallback,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              bindingKey: input.bindingKey,
              platformId: input.platformId,
              bindingStatus: input.bindingStatus,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F40_ROUTE_KEY,
            idempKey,
            requestHash: sha256Canonical(input),
            responseCode: 201,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responsePayload, 201);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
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

      const parsed = f40UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid platform integration update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch8TenantId(req, input.workspaceId);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const existing = await runtime.repos.f40Platform.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Platform integration binding not found.",
              },
            },
            404,
          );
        }

        const nextBindingStatus = input.bindingStatus ?? existing.bindingStatus;
        const nextStatus = input.status ?? existing.status;
        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextTimeout =
          input.fallbackTimeoutMs ??
          (typeof existingPayload.fallbackTimeoutMs === "number"
            ? existingPayload.fallbackTimeoutMs
            : F40_FALLBACK_SLA_MS);
        const nextPayload = {
          ...existingPayload,
          fallbackTimeoutMs: nextTimeout,
          fallback: evaluateStandaloneFallback({
            peerAvailable: nextBindingStatus === "bound",
            fallbackTimeoutMs: nextTimeout,
          }),
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F40_FEATURE_CODE,
          tenantId,
          id: existing.id,
          bindingStatus: nextBindingStatus,
          status: nextStatus,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f40Platform.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            bindingStatus: nextBindingStatus,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F40_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            bindingStatus: nextBindingStatus,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF40(updated),
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: { bindingStatus: nextBindingStatus, status: nextStatus },
          }),
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: err.message } },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Platform integration binding not found.",
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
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

      const parsed = f40DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid platform integration delete payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch8TenantId(req, input.workspaceId);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f40Platform.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Platform integration binding not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F40_FEATURE_CODE,
          entityId: input.id,
          actorId: auth.principal.actorId,
          action: "DELETE",
          payload: { id: input.id },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ deleted: true, id: input.id });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
    },
  };
}
