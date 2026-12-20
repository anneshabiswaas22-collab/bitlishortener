import { createHash, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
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
import type { F33I18nBundleRow } from "@/lib/r29/batch7/prisma-repositories";

export const F33_FEATURE_CODE = "R29-F33";
export const F33_ROUTE_KEY =
  "/api/v2/bitlishortener/full-i18n-rtl-regional-compliance-pack";
export const F33_CLOUD_EVENT_TYPE =
  "com.meridian.r29.full_i18n_rtl_regional_compliance_pack.v1";
export const F33_MAX_GZIP_BYTES = 15_360;

const RTL_LANGUAGE_PREFIXES = new Set(["ar", "he", "fa", "ur", "yi"]);

export const f33CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  bundleKey: z.string().min(1).max(128),
  locale: z.string().min(2).max(32),
  direction: z.enum(["ltr", "rtl"]).default("ltr"),
  regionCode: z.string().min(2).max(16),
  messages: z.record(z.string(), z.string()).default({}),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f33UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  direction: z.enum(["ltr", "rtl"]).optional(),
  messages: z.record(z.string(), z.string()).optional(),
  status: z.enum(["active", "draft", "archived"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f33DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export interface BundleSizeBudgetEvaluation {
  rawBytes: number;
  gzipBytes: number;
  maxGzipBytes: number;
  withinBudget: boolean;
  contentDigest: string;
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

export function resolveTextDirection(locale: string): "ltr" | "rtl" {
  const normalized = locale.trim().toLowerCase();
  const primarySubtag = normalized.split(/[-_]/)[0] ?? "";
  return RTL_LANGUAGE_PREFIXES.has(primarySubtag) ? "rtl" : "ltr";
}

export function evaluateBundleSizeBudget(
  messages: Record<string, string>,
): BundleSizeBudgetEvaluation {
  const serialized = canonicalJson(messages);
  const rawBuffer = Buffer.from(serialized, "utf8");
  const compressed = gzipSync(rawBuffer);
  const contentDigest = createHash("sha256").update(rawBuffer).digest("hex");
  return {
    rawBytes: rawBuffer.byteLength,
    gzipBytes: compressed.byteLength,
    maxGzipBytes: F33_MAX_GZIP_BYTES,
    withinBudget: compressed.byteLength <= F33_MAX_GZIP_BYTES,
    contentDigest,
  };
}

function serializeF33(row: F33I18nBundleRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    bundleKey: row.bundleKey,
    locale: row.locale,
    direction: row.direction,
    regionCode: row.regionCode,
    status: row.status,
    messages: payload.messages ?? {},
    sizeBudget: payload.sizeBudget ?? null,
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
    source: F33_ROUTE_KEY,
    type: F33_CLOUD_EVENT_TYPE,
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

export function createF33Handlers(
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
          const row = await runtime.repos.f33I18n.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "i18n bundle not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF33(row) });
        }

        const rows = await runtime.repos.f33I18n.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF33),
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

      const parsed = f33CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid i18n bundle payload.",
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
            F33_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const resolvedDirection =
          resolveTextDirection(input.locale) === "rtl"
            ? "rtl"
            : input.direction;
        const sizeBudget = evaluateBundleSizeBudget(input.messages);

        const payloadJson = {
          messages: input.messages,
          sizeBudget,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F33_FEATURE_CODE,
          tenantId,
          bundleKey: input.bundleKey,
          locale: input.locale,
          direction: resolvedDirection,
          regionCode: input.regionCode,
          contentDigest: sizeBudget.contentDigest,
          gzipBytes: sizeBudget.gzipBytes,
        });

        const created = await runtime.repos.f33I18n.create({
          tenantId,
          idempotencyKey: idempKey,
          bundleKey: input.bundleKey,
          locale: input.locale,
          direction: resolvedDirection,
          regionCode: input.regionCode,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F33_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            bundleKey: input.bundleKey,
            locale: input.locale,
            direction: resolvedDirection,
            regionCode: input.regionCode,
            sizeBudget,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF33(created),
          sizeBudget,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              bundleKey: input.bundleKey,
              locale: input.locale,
              direction: resolvedDirection,
              regionCode: input.regionCode,
              sizeBudget,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F33_ROUTE_KEY,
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
                message: "i18n bundle not found.",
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

      const parsed = f33UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid i18n bundle update payload.",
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
        const existing = await runtime.repos.f33I18n.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "i18n bundle not found.",
              },
            },
            404,
          );
        }

        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextMessages =
          input.messages ??
          ((existingPayload.messages ?? {}) as Record<string, string>);
        const nextDirection =
          input.direction ?? (existing.direction as "ltr" | "rtl");
        const nextStatus = input.status ?? existing.status;
        const sizeBudget = evaluateBundleSizeBudget(nextMessages);

        const nextPayload = {
          ...existingPayload,
          messages: nextMessages,
          sizeBudget,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F33_FEATURE_CODE,
          tenantId,
          id: existing.id,
          direction: nextDirection,
          status: nextStatus,
          contentDigest: sizeBudget.contentDigest,
          gzipBytes: sizeBudget.gzipBytes,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f33I18n.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            direction: nextDirection,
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

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F33_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            direction: nextDirection,
            status: nextStatus,
            sizeBudget,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF33(updated),
          sizeBudget,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: {
              direction: nextDirection,
              status: nextStatus,
              sizeBudget,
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
                message: "i18n bundle not found.",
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

      const parsed = f33DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid i18n bundle delete payload.",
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
        const deleted = await runtime.repos.f33I18n.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "i18n bundle not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F33_FEATURE_CODE,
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
                message: "i18n bundle not found.",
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
