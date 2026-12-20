import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch5Request,
  extractBatch5TenantId,
  getR29Batch5Runtime,
  type R29Batch5Runtime,
} from "@/lib/r29/batch5/composition-root";
import type { F23BiDashboardRow } from "@/lib/r29/batch5/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F23_FEATURE_CODE = "R29-F23";
export const F23_ROUTE_KEY =
  "/api/v2/bitlishortener/r37-embedded-analytics-executive-dashboards";
export const F23_EVENT_TYPE =
  "com.meridian.r29.r37_embedded_analytics_executive_dashboards.v1";

const DEFAULT_EMBED_TOKEN_TTL_SECONDS = 900;

export const f23CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  dashboardSlug: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  embedMode: z
    .enum(["signed_jwt", "private_iframe", "readonly_link"])
    .default("signed_jwt"),
  refreshSeconds: z.number().int().min(10).max(3600).default(60),
  widgets: z.array(z.string().min(1).max(64)).max(50).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f23UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  embedMode: z
    .enum(["signed_jwt", "private_iframe", "readonly_link"])
    .optional(),
  refreshSeconds: z.number().int().min(10).max(3600).optional(),
  status: z.enum(["active", "paused", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface BiEmbedTokenPayload {
  iss: string;
  aud: string;
  tenantId: string;
  dashboardSlug: string;
  embedMode: string;
  iat: number;
  exp: number;
}

export type BiEmbedTokenVerification =
  | { valid: true; payload: BiEmbedTokenPayload }
  | { valid: false; reason: string };

function base64UrlEncodeJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function base64UrlDecodeJson(segment: string): Record<string, unknown> | null {
  try {
    const raw = Buffer.from(segment, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function signBiEmbedToken(params: {
  signingSecret: string;
  tenantId: string;
  dashboardSlug: string;
  embedMode?: string;
  ttlSeconds?: number;
  nowEpochSeconds?: number;
}): string {
  const iat = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const ttlSeconds = Math.max(
    1,
    Math.floor(params.ttlSeconds ?? DEFAULT_EMBED_TOKEN_TTL_SECONDS),
  );
  const exp = iat + ttlSeconds;

  const headerSegment = base64UrlEncodeJson({ alg: "HS256", typ: "JWT" });
  const payload: BiEmbedTokenPayload = {
    iss: "meridian-r29-f23",
    aud: "bi-embed",
    tenantId: params.tenantId,
    dashboardSlug: params.dashboardSlug,
    embedMode: params.embedMode ?? "signed_jwt",
    iat,
    exp,
  };
  const payloadSegment = base64UrlEncodeJson(payload);
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signature = createHmac("sha256", params.signingSecret)
    .update(signingInput, "utf8")
    .digest("base64url");

  return `${signingInput}.${signature}`;
}

export function verifyBiEmbedToken(params: {
  token: string;
  signingSecret: string;
  expectedTenantId?: string;
  expectedDashboardSlug?: string;
  nowEpochSeconds?: number;
}): BiEmbedTokenVerification {
  const parts = params.token.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "Malformed JWT structure." };
  }
  const [headerSegment, payloadSegment, signatureSegment] = parts;
  if (!headerSegment || !payloadSegment || !signatureSegment) {
    return { valid: false, reason: "Missing JWT segment." };
  }

  const signingInput = `${headerSegment}.${payloadSegment}`;
  const expectedSig = createHmac("sha256", params.signingSecret)
    .update(signingInput, "utf8")
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(signatureSegment, "base64url");
  } catch {
    return { valid: false, reason: "Invalid signature encoding." };
  }

  if (
    expectedSig.length !== actualSig.length ||
    !timingSafeEqual(expectedSig, actualSig)
  ) {
    return { valid: false, reason: "Signature mismatch." };
  }

  const header = base64UrlDecodeJson(headerSegment);
  if (!header || header.alg !== "HS256" || header.typ !== "JWT") {
    return { valid: false, reason: "Unsupported JWT header." };
  }

  const rawPayload = base64UrlDecodeJson(payloadSegment);
  if (
    !rawPayload ||
    typeof rawPayload.iss !== "string" ||
    typeof rawPayload.aud !== "string" ||
    typeof rawPayload.tenantId !== "string" ||
    typeof rawPayload.dashboardSlug !== "string" ||
    typeof rawPayload.embedMode !== "string" ||
    typeof rawPayload.iat !== "number" ||
    typeof rawPayload.exp !== "number"
  ) {
    return { valid: false, reason: "Invalid JWT payload claims." };
  }

  const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (now >= rawPayload.exp) {
    return { valid: false, reason: "Embed token has expired." };
  }

  if (
    params.expectedTenantId &&
    rawPayload.tenantId !== params.expectedTenantId
  ) {
    return { valid: false, reason: "Embed token tenant mismatch." };
  }

  if (
    params.expectedDashboardSlug &&
    rawPayload.dashboardSlug !== params.expectedDashboardSlug
  ) {
    return { valid: false, reason: "Embed token dashboard slug mismatch." };
  }

  return {
    valid: true,
    payload: {
      iss: rawPayload.iss,
      aud: rawPayload.aud,
      tenantId: rawPayload.tenantId,
      dashboardSlug: rawPayload.dashboardSlug,
      embedMode: rawPayload.embedMode,
      iat: rawPayload.iat,
      exp: rawPayload.exp,
    },
  };
}

function formatDashboardRow(row: F23BiDashboardRow) {
  const payload =
    row.payloadJson && typeof row.payloadJson === "object"
      ? (row.payloadJson as Record<string, unknown>)
      : {};
  const widgets = Array.isArray(payload.widgets)
    ? payload.widgets.filter((item): item is string => typeof item === "string")
    : [];
  return {
    id: row.id,
    tenantId: row.tenantId,
    dashboardSlug: row.dashboardSlug,
    embedMode: row.embedMode,
    refreshSeconds: row.refreshSeconds,
    status: row.status,
    widgets,
    metadata:
      payload.metadata && typeof payload.metadata === "object"
        ? (payload.metadata as Record<string, unknown>)
        : {},
    version: row.version,
    auditChecksum: row.auditChecksum,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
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

export function createF23Handlers(
  getRuntime: () => R29Batch5Runtime = getR29Batch5Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const url = new URL(req.url);
        const tokenToVerify = url.searchParams.get("embedToken")?.trim();
        const expectedDashboardSlug =
          url.searchParams.get("dashboardSlug")?.trim() || undefined;

        const rows = await runtime.repos.f23Bi.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const baseBody: Record<string, unknown> = {
          feature: F23_FEATURE_CODE,
          tenantId: auth.principal.tenantId,
          items: rows.map(formatDashboardRow),
          count: rows.length,
        };

        if (tokenToVerify) {
          baseBody.tokenVerification = verifyBiEmbedToken({
            token: tokenToVerify,
            signingSecret: runtime.signingSecret,
            expectedTenantId: auth.principal.tenantId,
            expectedDashboardSlug,
          });
        }

        return jsonResponse(baseBody, 200);
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to list BI dashboards.",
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

      const parsed = f23CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F23 BI dashboard payload.",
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
            F23_ROUTE_KEY,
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

        const widgets = input.widgets ?? [];
        const embedToken = signBiEmbedToken({
          signingSecret: runtime.signingSecret,
          tenantId,
          dashboardSlug: input.dashboardSlug,
          embedMode: input.embedMode,
        });
        const embedTokenSha256 = sha256Canonical({ embedToken });

        const payloadJson = {
          widgets,
          metadata: input.metadata ?? {},
          embedTokenSha256,
        };
        const auditChecksum = sha256Canonical({
          feature: F23_FEATURE_CODE,
          tenantId,
          dashboardSlug: input.dashboardSlug,
          embedMode: input.embedMode,
          refreshSeconds: input.refreshSeconds,
          widgets,
          embedTokenSha256,
        });

        const created = await runtime.repos.f23Bi.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          dashboardSlug: input.dashboardSlug,
          embedMode: input.embedMode,
          refreshSeconds: input.refreshSeconds,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F23_EVENT_TYPE,
          source: F23_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            dashboardSlug: created.dashboardSlug,
            embedMode: created.embedMode,
            refreshSeconds: created.refreshSeconds,
            status: created.status,
            widgetCount: widgets.length,
            auditChecksum,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F23_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "bi.dashboard.create",
          payload: {
            dashboardSlug: created.dashboardSlug,
            embedMode: created.embedMode,
            refreshSeconds: created.refreshSeconds,
            auditChecksum,
          },
        });

        const responseBody = {
          feature: F23_FEATURE_CODE,
          tenantId,
          item: formatDashboardRow(created),
          embedToken,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F23_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: sha256Canonical({
              dashboardSlug: input.dashboardSlug,
              embedMode: input.embedMode,
              refreshSeconds: input.refreshSeconds,
              widgets,
            }),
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
                  : "Failed to create BI dashboard.",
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

      const parsed = f23UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F23 update payload.",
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
        const current = await runtime.repos.f23Bi.findById(tenantId, input.id);
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "BI dashboard not found for tenant.",
              },
            },
            404,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};

        const nextEmbedMode = input.embedMode ?? current.embedMode;
        const nextRefreshSeconds =
          input.refreshSeconds ?? current.refreshSeconds;
        const nextStatus = input.status ?? current.status;
        const nextEmbedToken = signBiEmbedToken({
          signingSecret: runtime.signingSecret,
          tenantId,
          dashboardSlug: current.dashboardSlug,
          embedMode: nextEmbedMode,
        });
        const nextEmbedTokenSha256 = sha256Canonical({
          embedToken: nextEmbedToken,
        });

        const nextPayload = {
          ...currentPayload,
          metadata: input.metadata ?? currentPayload.metadata ?? {},
          embedTokenSha256: nextEmbedTokenSha256,
        };

        const nextAuditChecksum = sha256Canonical({
          feature: F23_FEATURE_CODE,
          tenantId,
          dashboardSlug: current.dashboardSlug,
          embedMode: nextEmbedMode,
          refreshSeconds: nextRefreshSeconds,
          status: nextStatus,
          embedTokenSha256: nextEmbedTokenSha256,
        });

        const updated = await runtime.repos.f23Bi.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            embedMode: nextEmbedMode,
            refreshSeconds: nextRefreshSeconds,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum: nextAuditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F23_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "bi.dashboard.update",
          payload: {
            dashboardSlug: updated.dashboardSlug,
            embedMode: updated.embedMode,
            refreshSeconds: updated.refreshSeconds,
            status: updated.status,
            version: updated.version,
            auditChecksum: nextAuditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F23_FEATURE_CODE,
            tenantId,
            item: formatDashboardRow(updated),
            embedToken: nextEmbedToken,
          },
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
                  : "Failed to update BI dashboard.",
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
        await runtime.repos.f23Bi.deleteById(auth.principal.tenantId, id);
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F23_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "bi.dashboard.delete",
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F23_FEATURE_CODE, deleted: true, id },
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
                  : "Failed to delete BI dashboard.",
            },
          },
          500,
        );
      }
    },
  };
}
