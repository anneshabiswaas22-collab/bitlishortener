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
  authorizeBatch6Request,
  extractBatch6TenantId,
  getR29Batch6Runtime,
  type R29Batch6Runtime,
} from "@/lib/r29/batch6/composition-root";
import type { F27EnterpriseScimRow } from "@/lib/r29/batch6/prisma-repositories";

export const F27_FEATURE_CODE = "R29-F27";
export const F27_ROUTE_KEY =
  "/api/v2/bitlishortener/sso-saml-oidc-scim-immutable-audit-log";
export const F27_CLOUD_EVENT_TYPE =
  "com.meridian.r29.sso_saml_oidc_scim_immutable_audit_log.v1";

export const f27CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  connectionKey: z.string().min(1).max(128),
  protocol: z.enum(["oidc", "saml"]),
  scimGroupId: z.string().min(1).max(128),
  mappedRole: z.enum(["owner", "member", "viewer"]).default("member"),
  issuerUrl: z.string().url().max(512),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f27UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  mappedRole: z.enum(["owner", "member", "viewer"]).optional(),
  status: z.enum(["active", "suspended", "disabled"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f27DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export interface RebacTuple {
  namespace: "workspace";
  objectId: string;
  relation: "owner" | "member" | "viewer";
  subject: string;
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

export function buildScimRebacTuple(params: {
  tenantId: string;
  scimGroupId: string;
  mappedRole: "owner" | "member" | "viewer";
}): RebacTuple {
  return {
    namespace: "workspace",
    objectId: params.tenantId,
    relation: params.mappedRole,
    subject: `scim_group:${params.scimGroupId}`,
  };
}

export function signSsoAssertion(params: {
  tenantId: string;
  connectionKey: string;
  protocol: "oidc" | "saml";
  issuerUrl: string;
  scimGroupId: string;
  mappedRole: "owner" | "member" | "viewer";
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    conn: params.connectionKey,
    proto: params.protocol,
    iss: params.issuerUrl,
    grp: params.scimGroupId,
    role: params.mappedRole,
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

export function verifySsoAssertion(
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

function serializeF27(row: F27EnterpriseScimRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    connectionKey: row.connectionKey,
    protocol: row.protocol,
    scimGroupId: row.scimGroupId,
    mappedRole: row.mappedRole,
    status: row.status,
    issuerUrl: typeof payload.issuerUrl === "string" ? payload.issuerUrl : "",
    rebacTuple: payload.rebacTuple ?? null,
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
    source: F27_ROUTE_KEY,
    type: F27_CLOUD_EVENT_TYPE,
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

export function createF27Handlers(
  runtimeOverrides?: Partial<R29Batch6Runtime>,
) {
  const getRuntime = () => getR29Batch6Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch6TenantId(req);
      const auth = await authorizeBatch6Request({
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
          const row = await runtime.repos.f27Scim.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "SSO/SCIM connection not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF27(row) });
        }

        const rows = await runtime.repos.f27Scim.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF27),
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

      const parsed = f27CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid SSO/SCIM payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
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
            F27_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const rebacTuple = buildScimRebacTuple({
          tenantId,
          scimGroupId: input.scimGroupId,
          mappedRole: input.mappedRole,
        });
        const assertionToken = signSsoAssertion({
          tenantId,
          connectionKey: input.connectionKey,
          protocol: input.protocol,
          issuerUrl: input.issuerUrl,
          scimGroupId: input.scimGroupId,
          mappedRole: input.mappedRole,
          signingSecret: runtime.signingSecret,
        });

        const payloadJson = {
          issuerUrl: input.issuerUrl,
          rebacTuple,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F27_FEATURE_CODE,
          tenantId,
          connectionKey: input.connectionKey,
          protocol: input.protocol,
          scimGroupId: input.scimGroupId,
          mappedRole: input.mappedRole,
          rebacTuple,
        });

        const created = await runtime.repos.f27Scim.create({
          tenantId,
          idempotencyKey: idempKey,
          connectionKey: input.connectionKey,
          protocol: input.protocol,
          scimGroupId: input.scimGroupId,
          mappedRole: input.mappedRole,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F27_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            connectionKey: input.connectionKey,
            protocol: input.protocol,
            rebacTuple,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF27(created),
          rebacTuple,
          assertionToken,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: { connectionKey: input.connectionKey, rebacTuple },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F27_ROUTE_KEY,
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
                message: "SSO/SCIM connection not found.",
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

      const parsed = f27UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid SSO/SCIM update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const existing = await runtime.repos.f27Scim.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "SSO/SCIM connection not found.",
              },
            },
            404,
          );
        }

        const nextRole =
          input.mappedRole ??
          (existing.mappedRole as "owner" | "member" | "viewer");
        const nextStatus = input.status ?? existing.status;
        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextTuple = buildScimRebacTuple({
          tenantId,
          scimGroupId: existing.scimGroupId,
          mappedRole: nextRole,
        });
        const nextPayload = {
          ...existingPayload,
          rebacTuple: nextTuple,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F27_FEATURE_CODE,
          tenantId,
          id: existing.id,
          mappedRole: nextRole,
          status: nextStatus,
          rebacTuple: nextTuple,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f27Scim.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            mappedRole: nextRole,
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
          featureCode: F27_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            mappedRole: nextRole,
            status: nextStatus,
            rebacTuple: nextTuple,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF27(updated),
          rebacTuple: nextTuple,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: { mappedRole: nextRole, status: nextStatus },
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
                message: "SSO/SCIM connection not found.",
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

      const parsed = f27DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid SSO/SCIM delete payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f27Scim.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "SSO/SCIM connection not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F27_FEATURE_CODE,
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
                message: "SSO/SCIM connection not found.",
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
