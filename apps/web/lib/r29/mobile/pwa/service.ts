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
  authorizeBatch7Request,
  extractBatch7TenantId,
  getR29Batch7Runtime,
  type R29Batch7Runtime,
} from "@/lib/r29/batch7/composition-root";
import type { F34MobileSyncCursorRow } from "@/lib/r29/batch7/prisma-repositories";

export const F34_FEATURE_CODE = "R29-F34";
export const F34_ROUTE_KEY =
  "/api/v2/bitlishortener/offline-first-responsive-pwa-push-alerts";
export const F34_CLOUD_EVENT_TYPE =
  "com.meridian.r29.offline_first_responsive_pwa_push_alerts.v1";

export const f34CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  deviceKey: z.string().min(1).max(128),
  cursorSeq: z.number().int().min(0).default(0),
  pushEnabled: z.boolean().default(true),
  pushEndpoint: z.string().max(1024).optional(),
  pendingMutations: z.number().int().min(0).default(0),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f34UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  cursorSeq: z.number().int().min(0).optional(),
  pushEnabled: z.boolean().optional(),
  pendingMutations: z.number().int().min(0).optional(),
  status: z.enum(["active", "paused", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f34DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export type SyncCursorAdvanceResult =
  | { ok: true; delta: number }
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

export function advanceSyncCursor(
  currentCursor: number,
  nextCursor: number,
): SyncCursorAdvanceResult {
  if (!Number.isInteger(currentCursor) || currentCursor < 0) {
    return {
      ok: false,
      reason: `Invalid currentCursor (${currentCursor}); expected non-negative integer.`,
    };
  }
  if (!Number.isInteger(nextCursor) || nextCursor < 0) {
    return {
      ok: false,
      reason: `Invalid nextCursor (${nextCursor}); expected non-negative integer.`,
    };
  }
  if (nextCursor < currentCursor) {
    return {
      ok: false,
      reason: `Sync cursor regression rejected: nextCursor (${nextCursor}) < currentCursor (${currentCursor}).`,
    };
  }
  return { ok: true, delta: nextCursor - currentCursor };
}

export function signWebPushEnvelope(params: {
  tenantId: string;
  deviceKey: string;
  cursorSeq: number;
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    dev: params.deviceKey,
    seq: params.cursorSeq,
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

export function verifyWebPushEnvelope(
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

function serializeF34(row: F34MobileSyncCursorRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    deviceKey: row.deviceKey,
    cursorSeq: row.cursorSeq,
    pushEnabled: row.pushEnabled,
    status: row.status,
    pushEndpoint:
      typeof payload.pushEndpoint === "string" ? payload.pushEndpoint : null,
    pendingMutations:
      typeof payload.pendingMutations === "number"
        ? payload.pendingMutations
        : 0,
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
    source: F34_ROUTE_KEY,
    type: F34_CLOUD_EVENT_TYPE,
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

export function createF34Handlers(
  runtimeOverrides?: Partial<R29Batch7Runtime>,
) {
  const getRuntime = () => getR29Batch7Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch7TenantId(req);
      const auth = await authorizeBatch7Request({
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
          const row = await runtime.repos.f34Pwa.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "PWA sync cursor not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF34(row) });
        }

        const rows = await runtime.repos.f34Pwa.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF34),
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

      const parsed = f34CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid PWA sync cursor payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch7TenantId(req, input.workspaceId);
      const auth = await authorizeBatch7Request({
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
            F34_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const pushEnvelopeToken = signWebPushEnvelope({
          tenantId,
          deviceKey: input.deviceKey,
          cursorSeq: input.cursorSeq,
          signingSecret: runtime.signingSecret,
        });

        const payloadJson = {
          pushEndpoint: input.pushEndpoint ?? null,
          pendingMutations: input.pendingMutations,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F34_FEATURE_CODE,
          tenantId,
          deviceKey: input.deviceKey,
          cursorSeq: input.cursorSeq,
          pushEnabled: input.pushEnabled,
          pendingMutations: input.pendingMutations,
        });

        const created = await runtime.repos.f34Pwa.create({
          tenantId,
          idempotencyKey: idempKey,
          deviceKey: input.deviceKey,
          cursorSeq: input.cursorSeq,
          pushEnabled: input.pushEnabled,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F34_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            deviceKey: input.deviceKey,
            cursorSeq: input.cursorSeq,
            pushEnabled: input.pushEnabled,
            pendingMutations: input.pendingMutations,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF34(created),
          pushEnvelopeToken,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              deviceKey: input.deviceKey,
              cursorSeq: input.cursorSeq,
              pushEnabled: input.pushEnabled,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F34_ROUTE_KEY,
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
                message: "PWA sync cursor not found.",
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

      const parsed = f34UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid PWA sync cursor update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch7TenantId(req, input.workspaceId);
      const auth = await authorizeBatch7Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const existing = await runtime.repos.f34Pwa.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "PWA sync cursor not found.",
              },
            },
            404,
          );
        }

        const nextCursor = input.cursorSeq ?? existing.cursorSeq;
        const cursorCheck = advanceSyncCursor(existing.cursorSeq, nextCursor);
        if (!cursorCheck.ok) {
          return jsonResponse(
            {
              error: {
                code: "CURSOR_REGRESSION",
                message: cursorCheck.reason,
              },
            },
            409,
          );
        }

        const nextPushEnabled = input.pushEnabled ?? existing.pushEnabled;
        const nextStatus = input.status ?? existing.status;
        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextPendingMutations =
          input.pendingMutations ??
          (typeof existingPayload.pendingMutations === "number"
            ? existingPayload.pendingMutations
            : 0);
        const nextPayload = {
          ...existingPayload,
          pendingMutations: nextPendingMutations,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F34_FEATURE_CODE,
          tenantId,
          id: existing.id,
          cursorSeq: nextCursor,
          pushEnabled: nextPushEnabled,
          pendingMutations: nextPendingMutations,
          status: nextStatus,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f34Pwa.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            cursorSeq: nextCursor,
            pushEnabled: nextPushEnabled,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });
        if (!updated) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
                message: "Optimistic locking conflict; reload and retry.",
              },
            },
            409,
          );
        }

        const pushEnvelopeToken = signWebPushEnvelope({
          tenantId,
          deviceKey: updated.deviceKey,
          cursorSeq: nextCursor,
          signingSecret: runtime.signingSecret,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F34_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            cursorSeq: nextCursor,
            cursorDelta: cursorCheck.delta,
            pushEnabled: nextPushEnabled,
            pendingMutations: nextPendingMutations,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF34(updated),
          cursorDelta: cursorCheck.delta,
          pushEnvelopeToken,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: {
              cursorSeq: nextCursor,
              cursorDelta: cursorCheck.delta,
              pushEnabled: nextPushEnabled,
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
                message: "PWA sync cursor not found.",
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

      const parsed = f34DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid PWA sync cursor delete payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch7TenantId(req, input.workspaceId);
      const auth = await authorizeBatch7Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f34Pwa.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "PWA sync cursor not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F34_FEATURE_CODE,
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
                message: "PWA sync cursor not found.",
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
