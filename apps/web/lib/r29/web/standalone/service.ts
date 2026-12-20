import { createHash, randomUUID } from "node:crypto";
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
import type { F38WebWorkspaceSessionRow } from "@/lib/r29/batch8/prisma-repositories";

export const F38_FEATURE_CODE = "R29-F38";
export const F38_ROUTE_KEY =
  "/api/v2/bitlishortener/standalone-web-application";
export const F38_CLOUD_EVENT_TYPE =
  "com.meridian.r29.standalone_web_application.v1";

export const F38_CANONICAL_ROUTES = {
  links: "/links",
  analytics: "/analytics",
  partners: "/partners",
  domains: "/domains",
  experiments: "/experiments",
  settings: "/settings",
} as const;

export const f38CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  sessionKey: z.string().min(1).max(128),
  shellVersion: z.string().min(1).max(64).default("1.0.0"),
  theme: z.enum(["system", "light", "dark"]).default("system"),
  commandPaletteEnabled: z.boolean().default(true),
  standaloneMode: z.boolean().default(true),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f38UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  theme: z.enum(["system", "light", "dark"]).optional(),
  commandPaletteEnabled: z.boolean().optional(),
  standaloneMode: z.boolean().optional(),
  status: z.enum(["active", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f38DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export interface WebBootstrapManifest {
  tenantId: string;
  userId: string;
  shellVersion: string;
  standaloneMode: boolean;
  standaloneGuaranteed: true;
  routes: {
    links: "/links";
    analytics: "/analytics";
    partners: "/partners";
    domains: "/domains";
    experiments: "/experiments";
    settings: "/settings";
  };
  manifestDigest: string;
}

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

export function buildWebBootstrapManifest(params: {
  tenantId: string;
  userId: string;
  shellVersion: string;
  standaloneMode: boolean;
}): WebBootstrapManifest {
  const routes = { ...F38_CANONICAL_ROUTES };
  const standaloneGuaranteed = true as const;
  const manifestDigest = sha256Canonical({
    feature: F38_FEATURE_CODE,
    tenantId: params.tenantId,
    userId: params.userId,
    shellVersion: params.shellVersion,
    standaloneMode: params.standaloneMode,
    standaloneGuaranteed,
    routes,
  });

  return {
    tenantId: params.tenantId,
    userId: params.userId,
    shellVersion: params.shellVersion,
    standaloneMode: params.standaloneMode,
    standaloneGuaranteed,
    routes,
    manifestDigest,
  };
}

function serializeF38(row: F38WebWorkspaceSessionRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    sessionKey: row.sessionKey,
    userId: row.userId,
    shellVersion: row.shellVersion,
    status: row.status,
    theme: payload.theme ?? "system",
    commandPaletteEnabled: payload.commandPaletteEnabled ?? true,
    standaloneMode: payload.standaloneMode ?? true,
    bootstrapManifest: payload.bootstrapManifest ?? null,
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
    source: F38_ROUTE_KEY,
    type: F38_CLOUD_EVENT_TYPE,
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

export function createF38Handlers(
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
          const row = await runtime.repos.f38Web.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Standalone web session not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF38(row) });
        }

        const rows = await runtime.repos.f38Web.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF38),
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

      const parsed = f38CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid standalone web session payload.",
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
      const userId = auth.principal.actorId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            tenantId,
            F38_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const bootstrapManifest = buildWebBootstrapManifest({
          tenantId,
          userId,
          shellVersion: input.shellVersion,
          standaloneMode: input.standaloneMode,
        });

        const payloadJson = {
          theme: input.theme,
          commandPaletteEnabled: input.commandPaletteEnabled,
          standaloneMode: input.standaloneMode,
          bootstrapManifest,
          metadata: input.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          feature: F38_FEATURE_CODE,
          tenantId,
          sessionKey: input.sessionKey,
          userId,
          shellVersion: input.shellVersion,
          theme: input.theme,
          commandPaletteEnabled: input.commandPaletteEnabled,
          standaloneMode: input.standaloneMode,
          manifestDigest: bootstrapManifest.manifestDigest,
        });

        const created = await runtime.repos.f38Web.create({
          tenantId,
          idempotencyKey: idempKey,
          sessionKey: input.sessionKey,
          userId,
          shellVersion: input.shellVersion,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: userId,
          updatedBy: userId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F38_FEATURE_CODE,
          entityId: created.id,
          actorId: userId,
          action: "CREATE",
          payload: {
            sessionKey: input.sessionKey,
            userId,
            shellVersion: input.shellVersion,
            theme: input.theme,
            commandPaletteEnabled: input.commandPaletteEnabled,
            standaloneMode: input.standaloneMode,
            manifestDigest: bootstrapManifest.manifestDigest,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF38(created),
          bootstrapManifest,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              sessionKey: input.sessionKey,
              userId,
              shellVersion: input.shellVersion,
              theme: input.theme,
              commandPaletteEnabled: input.commandPaletteEnabled,
              standaloneMode: input.standaloneMode,
              manifestDigest: bootstrapManifest.manifestDigest,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F38_ROUTE_KEY,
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
                message: "Standalone web session not found.",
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

      const parsed = f38UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid standalone web session update payload.",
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
      const actorId = auth.principal.actorId;

      try {
        const existing = await runtime.repos.f38Web.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Standalone web session not found.",
              },
            },
            404,
          );
        }

        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextTheme =
          input.theme ??
          (existingPayload.theme as "system" | "light" | "dark") ??
          "system";
        const nextCommandPaletteEnabled =
          input.commandPaletteEnabled ??
          (existingPayload.commandPaletteEnabled as boolean) ??
          true;
        const nextStandaloneMode =
          input.standaloneMode ??
          (existingPayload.standaloneMode as boolean) ??
          true;
        const nextStatus = input.status ?? existing.status;

        const bootstrapManifest = buildWebBootstrapManifest({
          tenantId,
          userId: existing.userId,
          shellVersion: existing.shellVersion,
          standaloneMode: nextStandaloneMode,
        });

        const nextPayload = {
          ...existingPayload,
          theme: nextTheme,
          commandPaletteEnabled: nextCommandPaletteEnabled,
          standaloneMode: nextStandaloneMode,
          bootstrapManifest,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          feature: F38_FEATURE_CODE,
          tenantId,
          id: existing.id,
          userId: existing.userId,
          shellVersion: existing.shellVersion,
          theme: nextTheme,
          commandPaletteEnabled: nextCommandPaletteEnabled,
          standaloneMode: nextStandaloneMode,
          status: nextStatus,
          manifestDigest: bootstrapManifest.manifestDigest,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f38Web.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: actorId,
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

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F38_FEATURE_CODE,
          entityId: updated.id,
          actorId,
          action: "UPDATE",
          payload: {
            theme: nextTheme,
            commandPaletteEnabled: nextCommandPaletteEnabled,
            standaloneMode: nextStandaloneMode,
            status: nextStatus,
            manifestDigest: bootstrapManifest.manifestDigest,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF38(updated),
          bootstrapManifest,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: {
              theme: nextTheme,
              commandPaletteEnabled: nextCommandPaletteEnabled,
              standaloneMode: nextStandaloneMode,
              status: nextStatus,
              manifestDigest: bootstrapManifest.manifestDigest,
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
                message: "Standalone web session not found.",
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

      const parsed = f38DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid standalone web session delete payload.",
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
        const deleted = await runtime.repos.f38Web.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Standalone web session not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F38_FEATURE_CODE,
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
                message: "Standalone web session not found.",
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
