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
import type { F37FederationLinkRow } from "@/lib/r29/batch8/prisma-repositories";

export const F37_FEATURE_CODE = "R29-F37";
export const F37_ROUTE_KEY =
  "/api/v2/bitlishortener/cross-org-federated-sharing-data-marketplace";
export const F37_CLOUD_EVENT_TYPE =
  "com.meridian.r29.cross_org_federated_sharing_data_marketplace.v1";

export type FederationHandshakeState =
  | "proposed"
  | "negotiated"
  | "active"
  | "revoked";

const ALLOWED_HANDSHAKE_TRANSITIONS: Record<
  FederationHandshakeState,
  FederationHandshakeState[]
> = {
  proposed: ["negotiated", "revoked"],
  negotiated: ["active", "revoked"],
  active: ["revoked"],
  revoked: [],
};

export function isValidHandshakeTransition(
  from: FederationHandshakeState,
  to: FederationHandshakeState,
): boolean {
  if (from === to) return true;
  return ALLOWED_HANDSHAKE_TRANSITIONS[from]?.includes(to) ?? false;
}

export const f37CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  federationKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  partnerOrgId: z.string().min(2).max(128),
  offeredScopes: z.array(z.string().min(1).max(64)).max(32).default([]),
  requestedScopes: z.array(z.string().min(1).max(64)).max(32).default([]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f37UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  handshakeState: z
    .enum(["proposed", "negotiated", "active", "revoked"])
    .optional(),
  status: z.enum(["active", "suspended", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f37DeleteSchema = z.object({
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

export function negotiateCapabilities(
  offeredScopes: string[],
  requestedScopes: string[],
): {
  grantedScopes: string[];
  negotiationDigest: string;
  withinSla: boolean;
} {
  const offeredSet = new Set(
    offeredScopes.map((s) => s.trim()).filter(Boolean),
  );
  const grantedScopes = [
    ...new Set(
      requestedScopes
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && offeredSet.has(s)),
    ),
  ].sort();
  return {
    grantedScopes,
    negotiationDigest: sha256Canonical({
      offered: [...offeredSet].sort(),
      granted: grantedScopes,
    }),
    withinSla: true,
  };
}

export function signFederationGrant(params: {
  tenantId: string;
  federationKey: string;
  partnerOrgId: string;
  grantedScopes: string[];
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    fed: params.federationKey,
    partner: params.partnerOrgId,
    scopes: [...params.grantedScopes].sort(),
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

export function verifyFederationGrant(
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

function serializeF37(row: F37FederationLinkRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    federationKey: row.federationKey,
    partnerOrgId: row.partnerOrgId,
    handshakeState: row.handshakeState,
    status: row.status,
    grantedScopes: Array.isArray(payload.grantedScopes)
      ? payload.grantedScopes
      : [],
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
    source: F37_ROUTE_KEY,
    type: F37_CLOUD_EVENT_TYPE,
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

export function createF37Handlers(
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
          const row = await runtime.repos.f37Federation.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Federation link not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF37(row) });
        }

        const rows = await runtime.repos.f37Federation.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF37),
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

      const parsed = f37CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid federation link payload.",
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
            F37_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const negotiation = negotiateCapabilities(
          input.offeredScopes,
          input.requestedScopes,
        );
        const grantToken = signFederationGrant({
          tenantId,
          federationKey: input.federationKey,
          partnerOrgId: input.partnerOrgId,
          grantedScopes: negotiation.grantedScopes,
          signingSecret: runtime.signingSecret,
        });
        const payloadJson = {
          offeredScopes: input.offeredScopes,
          requestedScopes: input.requestedScopes,
          grantedScopes: negotiation.grantedScopes,
          negotiationDigest: negotiation.negotiationDigest,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F37_FEATURE_CODE,
          tenantId,
          federationKey: input.federationKey,
          partnerOrgId: input.partnerOrgId,
          grantedScopes: negotiation.grantedScopes,
        });

        const created = await runtime.repos.f37Federation.create({
          tenantId,
          idempotencyKey: idempKey,
          federationKey: input.federationKey,
          partnerOrgId: input.partnerOrgId,
          handshakeState: "proposed",
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F37_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            federationKey: input.federationKey,
            partnerOrgId: input.partnerOrgId,
            grantedScopes: negotiation.grantedScopes,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF37(created),
          grantToken,
          negotiation,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              federationKey: input.federationKey,
              partnerOrgId: input.partnerOrgId,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F37_ROUTE_KEY,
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

      const parsed = f37UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid federation link update payload.",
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
        const existing = await runtime.repos.f37Federation.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Federation link not found.",
              },
            },
            404,
          );
        }

        const currentState =
          existing.handshakeState as FederationHandshakeState;
        const nextState = input.handshakeState ?? currentState;
        if (!isValidHandshakeTransition(currentState, nextState)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Cannot transition federation handshake from ${currentState} to ${nextState}.`,
              },
            },
            409,
          );
        }

        const nextStatus = input.status ?? existing.status;
        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextPayload = {
          ...existingPayload,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F37_FEATURE_CODE,
          tenantId,
          id: existing.id,
          handshakeState: nextState,
          status: nextStatus,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f37Federation.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            handshakeState: nextState,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F37_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            handshakeState: nextState,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF37(updated),
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: { handshakeState: nextState, status: nextStatus },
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
                message: "Federation link not found.",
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

      const parsed = f37DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid federation link delete payload.",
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
        const deleted = await runtime.repos.f37Federation.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Federation link not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F37_FEATURE_CODE,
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
