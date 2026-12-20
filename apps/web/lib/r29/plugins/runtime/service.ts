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
import type { F32InstalledExtensionRow } from "@/lib/r29/batch7/prisma-repositories";

export const F32_FEATURE_CODE = "R29-F32";
export const F32_ROUTE_KEY =
  "/api/v2/bitlishortener/sandboxed-plugin-marketplace-hook-runtime";
export const F32_CLOUD_EVENT_TYPE =
  "com.meridian.r29.sandboxed_plugin_marketplace_hook_runtime.v1";
export const F32_COLD_START_SLA_MS = 20;

export const ALLOWED_SANDBOX_CAPABILITIES = new Set([
  "links:read",
  "links:write",
  "analytics:read",
  "webhooks:emit",
  "kv:read",
  "kv:write",
]);

export const f32CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  pluginKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  hookEvent: z.string().min(2).max(128),
  sandboxTier: z.enum(["isolate", "wasm", "worker"]).default("isolate"),
  capabilities: z.array(z.string().min(1).max(64)).max(20).default([]),
  coldStartBudgetMs: z.number().int().min(1).max(1000).default(20),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f32UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  sandboxTier: z.enum(["isolate", "wasm", "worker"]).optional(),
  capabilities: z.array(z.string().min(1).max(64)).max(20).optional(),
  status: z.enum(["active", "suspended", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f32DeleteSchema = z.object({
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

export function validateCapabilityManifest(capabilities: string[]): {
  valid: boolean;
  denied: string[];
  normalized: string[];
} {
  const normalized = [...new Set(capabilities.map((c) => c.trim()))].sort();
  const denied = normalized.filter((c) => !ALLOWED_SANDBOX_CAPABILITIES.has(c));
  return { valid: denied.length === 0, denied, normalized };
}

export function signPluginHookInvocation(params: {
  tenantId: string;
  pluginKey: string;
  hookEvent: string;
  capabilities: string[];
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    plugin: params.pluginKey,
    event: params.hookEvent,
    caps: [...params.capabilities].sort(),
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

export function verifyPluginHookInvocation(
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

function serializeF32(row: F32InstalledExtensionRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    pluginKey: row.pluginKey,
    hookEvent: row.hookEvent,
    sandboxTier: row.sandboxTier,
    status: row.status,
    capabilities: Array.isArray(payload.capabilities)
      ? payload.capabilities
      : [],
    coldStartBudgetMs:
      typeof payload.coldStartBudgetMs === "number"
        ? payload.coldStartBudgetMs
        : F32_COLD_START_SLA_MS,
    withinColdStartSla:
      typeof payload.withinColdStartSla === "boolean"
        ? payload.withinColdStartSla
        : true,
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
    source: F32_ROUTE_KEY,
    type: F32_CLOUD_EVENT_TYPE,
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

export function createF32Handlers(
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
          const row = await runtime.repos.f32Plugins.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Installed plugin not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF32(row) });
        }

        const rows = await runtime.repos.f32Plugins.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF32),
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

      const parsed = f32CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid plugin runtime payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const capCheck = validateCapabilityManifest(input.capabilities);
      if (!capCheck.valid) {
        return jsonResponse(
          {
            error: {
              code: "CAPABILITY_DENIED",
              message: `Disallowed sandbox capabilities: ${capCheck.denied.join(", ")}`,
              denied: capCheck.denied,
            },
          },
          403,
        );
      }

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
            F32_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const withinColdStartSla =
          input.coldStartBudgetMs <= F32_COLD_START_SLA_MS;
        const hookSignature = signPluginHookInvocation({
          tenantId,
          pluginKey: input.pluginKey,
          hookEvent: input.hookEvent,
          capabilities: capCheck.normalized,
          signingSecret: runtime.signingSecret,
        });

        const payloadJson = {
          capabilities: capCheck.normalized,
          coldStartBudgetMs: input.coldStartBudgetMs,
          withinColdStartSla,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F32_FEATURE_CODE,
          tenantId,
          pluginKey: input.pluginKey,
          hookEvent: input.hookEvent,
          sandboxTier: input.sandboxTier,
          capabilities: capCheck.normalized,
        });

        const created = await runtime.repos.f32Plugins.create({
          tenantId,
          idempotencyKey: idempKey,
          pluginKey: input.pluginKey,
          hookEvent: input.hookEvent,
          sandboxTier: input.sandboxTier,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F32_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            pluginKey: input.pluginKey,
            sandboxTier: input.sandboxTier,
            capabilities: capCheck.normalized,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF32(created),
          hookSignature,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              pluginKey: input.pluginKey,
              hookEvent: input.hookEvent,
              sandboxTier: input.sandboxTier,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F32_ROUTE_KEY,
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

      const parsed = f32UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid plugin update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      if (input.capabilities) {
        const capCheck = validateCapabilityManifest(input.capabilities);
        if (!capCheck.valid) {
          return jsonResponse(
            {
              error: {
                code: "CAPABILITY_DENIED",
                message: `Disallowed sandbox capabilities: ${capCheck.denied.join(", ")}`,
              },
            },
            403,
          );
        }
      }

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
        const existing = await runtime.repos.f32Plugins.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Installed plugin not found.",
              },
            },
            404,
          );
        }

        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextTier = input.sandboxTier ?? existing.sandboxTier;
        const nextStatus = input.status ?? existing.status;
        const nextCaps = input.capabilities
          ? validateCapabilityManifest(input.capabilities).normalized
          : ((existingPayload.capabilities as string[] | undefined) ?? []);

        const nextPayload = {
          ...existingPayload,
          capabilities: nextCaps,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F32_FEATURE_CODE,
          tenantId,
          id: existing.id,
          sandboxTier: nextTier,
          status: nextStatus,
          capabilities: nextCaps,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f32Plugins.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            sandboxTier: nextTier,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F32_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            sandboxTier: nextTier,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF32(updated),
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: { sandboxTier: nextTier, status: nextStatus },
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
                message: "Installed plugin not found.",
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

      const parsed = f32DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid plugin delete payload.",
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
        const deleted = await runtime.repos.f32Plugins.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Installed plugin not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F32_FEATURE_CODE,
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
