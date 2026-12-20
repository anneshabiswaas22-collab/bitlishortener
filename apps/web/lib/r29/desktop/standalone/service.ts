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
import type { F39DesktopSyncStateRow } from "@/lib/r29/batch8/prisma-repositories";

export const F39_FEATURE_CODE = "R29-F39";
export const F39_ROUTE_KEY =
  "/api/v2/bitlishortener/standalone-desktop-application";
export const F39_CLOUD_EVENT_TYPE =
  "com.meridian.r29.standalone_desktop_application.v1";

export const f39CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  deviceId: z.string().min(1).max(128),
  platform: z.enum(["macos", "windows", "linux"]).default("macos"),
  lastSeq: z.number().int().min(0).default(0),
  airGappedMode: z.boolean().default(false),
  pendingOpsCount: z.number().int().min(0).default(0),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f39UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  lastSeq: z.number().int().min(0).optional(),
  airGappedMode: z.boolean().optional(),
  pendingOpsCount: z.number().int().min(0).optional(),
  status: z.enum(["active", "suspended", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f39DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export type DesktopDeltaReconcileResult =
  | { ok: true; appliedOps: number }
  | { ok: false; reason: string };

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

export function reconcileDesktopDelta(
  currentSeq: number,
  nextSeq: number,
): DesktopDeltaReconcileResult {
  if (!Number.isInteger(currentSeq) || currentSeq < 0) {
    return {
      ok: false,
      reason: `Invalid currentSeq (${currentSeq}); expected non-negative integer.`,
    };
  }
  if (!Number.isInteger(nextSeq) || nextSeq < 0) {
    return {
      ok: false,
      reason: `Invalid nextSeq (${nextSeq}); expected non-negative integer.`,
    };
  }
  if (nextSeq < currentSeq) {
    return {
      ok: false,
      reason: `Delta sequence regression rejected: nextSeq (${nextSeq}) < currentSeq (${currentSeq}).`,
    };
  }
  return { ok: true, appliedOps: nextSeq - currentSeq };
}

export function signDesktopUpdaterManifest(params: {
  tenantId: string;
  deviceId: string;
  platform: string;
  lastSeq: number;
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    dev: params.deviceId,
    plt: params.platform,
    seq: params.lastSeq,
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

export function verifyDesktopUpdaterManifest(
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

function serializeF39(row: F39DesktopSyncStateRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    deviceId: row.deviceId,
    platform: typeof payload.platform === "string" ? payload.platform : "macos",
    lastSeq: row.lastSeq,
    airGappedMode: row.airGappedMode,
    pendingOpsCount:
      typeof payload.pendingOpsCount === "number" ? payload.pendingOpsCount : 0,
    status: row.status,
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
    source: F39_ROUTE_KEY,
    type: F39_CLOUD_EVENT_TYPE,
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

export function createF39Handlers(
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
          const row = await runtime.repos.f39Desktop.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Desktop sync state not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF39(row) });
        }

        const rows = await runtime.repos.f39Desktop.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF39),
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

      const parsed = f39CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid desktop sync state payload.",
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
            F39_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const updaterManifestToken = signDesktopUpdaterManifest({
          tenantId,
          deviceId: input.deviceId,
          platform: input.platform,
          lastSeq: input.lastSeq,
          signingSecret: runtime.signingSecret,
        });

        const payloadJson = {
          platform: input.platform,
          pendingOpsCount: input.pendingOpsCount,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F39_FEATURE_CODE,
          tenantId,
          deviceId: input.deviceId,
          platform: input.platform,
          lastSeq: input.lastSeq,
          airGappedMode: input.airGappedMode,
          pendingOpsCount: input.pendingOpsCount,
        });

        const created = await runtime.repos.f39Desktop.create({
          tenantId,
          idempotencyKey: idempKey,
          deviceId: input.deviceId,
          lastSeq: input.lastSeq,
          airGappedMode: input.airGappedMode,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F39_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            deviceId: input.deviceId,
            platform: input.platform,
            lastSeq: input.lastSeq,
            airGappedMode: input.airGappedMode,
            pendingOpsCount: input.pendingOpsCount,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF39(created),
          updaterManifestToken,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              deviceId: input.deviceId,
              platform: input.platform,
              lastSeq: input.lastSeq,
              airGappedMode: input.airGappedMode,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F39_ROUTE_KEY,
            idempKey,
            requestHash: sha256Canonical(input),
            responseCode: 201,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responsePayload, 201);
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
                message: err.message,
              },
            },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Desktop sync state not found.",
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

      const parsed = f39UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid desktop sync state update payload.",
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
        const existing = await runtime.repos.f39Desktop.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Desktop sync state not found.",
              },
            },
            404,
          );
        }

        const nextSeq = input.lastSeq ?? existing.lastSeq;
        const deltaCheck = reconcileDesktopDelta(existing.lastSeq, nextSeq);
        if (!deltaCheck.ok) {
          return jsonResponse(
            {
              error: {
                code: "SEQUENCE_REGRESSION",
                message: deltaCheck.reason,
              },
            },
            409,
          );
        }

        const nextAirGappedMode = input.airGappedMode ?? existing.airGappedMode;
        const nextStatus = input.status ?? existing.status;
        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const platform =
          typeof existingPayload.platform === "string"
            ? existingPayload.platform
            : "macos";
        const nextPendingOpsCount =
          input.pendingOpsCount ??
          (typeof existingPayload.pendingOpsCount === "number"
            ? existingPayload.pendingOpsCount
            : 0);
        const nextPayload = {
          ...existingPayload,
          platform,
          pendingOpsCount: nextPendingOpsCount,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F39_FEATURE_CODE,
          tenantId,
          id: existing.id,
          lastSeq: nextSeq,
          airGappedMode: nextAirGappedMode,
          pendingOpsCount: nextPendingOpsCount,
          status: nextStatus,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f39Desktop.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            lastSeq: nextSeq,
            airGappedMode: nextAirGappedMode,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        const updaterManifestToken = signDesktopUpdaterManifest({
          tenantId,
          deviceId: updated.deviceId,
          platform,
          lastSeq: nextSeq,
          signingSecret: runtime.signingSecret,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F39_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            lastSeq: nextSeq,
            appliedOps: deltaCheck.appliedOps,
            airGappedMode: nextAirGappedMode,
            pendingOpsCount: nextPendingOpsCount,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF39(updated),
          appliedOps: deltaCheck.appliedOps,
          updaterManifestToken,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: {
              lastSeq: nextSeq,
              appliedOps: deltaCheck.appliedOps,
              airGappedMode: nextAirGappedMode,
              status: nextStatus,
            },
          }),
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
                message: err.message,
              },
            },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Desktop sync state not found.",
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

      const parsed = f39DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid desktop sync state delete payload.",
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
        const deleted = await runtime.repos.f39Desktop.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Desktop sync state not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F39_FEATURE_CODE,
          entityId: input.id,
          actorId: auth.principal.actorId,
          action: "DELETE",
          payload: { id: input.id },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ deleted: true, id: input.id });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
                message: err.message,
              },
            },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Desktop sync state not found.",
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
  };
}
