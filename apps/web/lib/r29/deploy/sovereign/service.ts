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
import type { F31SovereignReleaseRow } from "@/lib/r29/batch7/prisma-repositories";

export const F31_FEATURE_CODE = "R29-F31";
export const F31_ROUTE_KEY =
  "/api/v2/bitlishortener/air-gapped-sovereign-docker-helm-bundle";
export const F31_CLOUD_EVENT_TYPE =
  "com.meridian.r29.air_gapped_sovereign_docker_helm_bundle.v1";

export type F31ReconcileState =
  | "staged"
  | "reconciling"
  | "ready"
  | "rolled_back"
  | "failed";

export type F31ReleaseStatus = "active" | "suspended" | "archived";

export const f31CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  releaseKey: z.string().min(1).max(128),
  chartVersion: z.string().min(1).max(64),
  airGapped: z.boolean().default(true),
  registryMirror: z.string().min(1).max(512),
  imageDigests: z.array(z.string().min(1).max(256)).default([]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f31UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  reconcileState: z
    .enum(["staged", "reconciling", "ready", "rolled_back", "failed"])
    .optional(),
  status: z.enum(["active", "suspended", "archived"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f31DeleteSchema = z.object({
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

export function computeBundleManifestDigest(params: {
  chartVersion: string;
  airGapped: boolean;
  registryMirror: string;
  imageDigests: readonly string[];
}): string {
  const sortedDigests = [...params.imageDigests].sort((a, b) =>
    a.localeCompare(b),
  );
  return sha256Canonical({
    chartVersion: params.chartVersion,
    airGapped: params.airGapped,
    registryMirror: params.registryMirror,
    imageDigests: sortedDigests,
  });
}

export function signGitOpsBundleAttestation(params: {
  tenantId: string;
  releaseKey: string;
  manifestDigest: string;
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    rel: params.releaseKey,
    dig: params.manifestDigest,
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

export function verifyGitOpsBundleAttestation(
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

const VALID_RECONCILE_TRANSITIONS: Record<
  F31ReconcileState,
  ReadonlySet<F31ReconcileState>
> = {
  staged: new Set<F31ReconcileState>(["reconciling"]),
  reconciling: new Set<F31ReconcileState>(["ready", "failed", "rolled_back"]),
  ready: new Set<F31ReconcileState>(["rolled_back"]),
  failed: new Set<F31ReconcileState>(["reconciling", "rolled_back"]),
  rolled_back: new Set<F31ReconcileState>(["staged", "reconciling"]),
};

export function isValidReconcileTransition(from: string, to: string): boolean {
  const allowed = VALID_RECONCILE_TRANSITIONS[from as F31ReconcileState];
  if (!allowed) {
    return false;
  }
  return allowed.has(to as F31ReconcileState);
}

function serializeF31(row: F31SovereignReleaseRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    releaseKey: row.releaseKey,
    chartVersion: row.chartVersion,
    airGapped: row.airGapped,
    reconcileState: row.reconcileState,
    status: row.status,
    registryMirror:
      typeof payload.registryMirror === "string" ? payload.registryMirror : "",
    imageDigests: Array.isArray(payload.imageDigests)
      ? payload.imageDigests
      : [],
    manifestDigest:
      typeof payload.manifestDigest === "string" ? payload.manifestDigest : "",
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
    source: F31_ROUTE_KEY,
    type: F31_CLOUD_EVENT_TYPE,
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

export function createF31Handlers(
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
          const row = await runtime.repos.f31Deploy.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Sovereign deployment bundle not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF31(row) });
        }

        const rows = await runtime.repos.f31Deploy.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF31),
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

      const parsed = f31CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sovereign deployment bundle payload.",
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
            F31_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const sortedImageDigests = [...input.imageDigests].sort((a, b) =>
          a.localeCompare(b),
        );
        const manifestDigest = computeBundleManifestDigest({
          chartVersion: input.chartVersion,
          airGapped: input.airGapped,
          registryMirror: input.registryMirror,
          imageDigests: sortedImageDigests,
        });
        const attestationToken = signGitOpsBundleAttestation({
          tenantId,
          releaseKey: input.releaseKey,
          manifestDigest,
          signingSecret: runtime.signingSecret,
        });

        const payloadJson = {
          registryMirror: input.registryMirror,
          imageDigests: sortedImageDigests,
          manifestDigest,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F31_FEATURE_CODE,
          tenantId,
          releaseKey: input.releaseKey,
          chartVersion: input.chartVersion,
          airGapped: input.airGapped,
          reconcileState: "staged",
          manifestDigest,
        });

        const created = await runtime.repos.f31Deploy.create({
          tenantId,
          idempotencyKey: idempKey,
          releaseKey: input.releaseKey,
          chartVersion: input.chartVersion,
          airGapped: input.airGapped,
          reconcileState: "staged",
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F31_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            releaseKey: input.releaseKey,
            chartVersion: input.chartVersion,
            airGapped: input.airGapped,
            reconcileState: "staged",
            manifestDigest,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF31(created),
          manifestDigest,
          attestationToken,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              releaseKey: input.releaseKey,
              chartVersion: input.chartVersion,
              manifestDigest,
              reconcileState: "staged",
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F31_ROUTE_KEY,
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
                message: "Sovereign deployment bundle not found.",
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

      const parsed = f31UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sovereign deployment bundle update payload.",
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
        const existing = await runtime.repos.f31Deploy.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Sovereign deployment bundle not found.",
              },
            },
            404,
          );
        }

        const nextReconcileState =
          input.reconcileState ?? existing.reconcileState;
        if (
          input.reconcileState !== undefined &&
          input.reconcileState !== existing.reconcileState &&
          !isValidReconcileTransition(
            existing.reconcileState,
            input.reconcileState,
          )
        ) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Cannot transition reconcileState from '${existing.reconcileState}' to '${input.reconcileState}'.`,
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
        const manifestDigest =
          typeof existingPayload.manifestDigest === "string"
            ? existingPayload.manifestDigest
            : computeBundleManifestDigest({
                chartVersion: existing.chartVersion,
                airGapped: existing.airGapped,
                registryMirror:
                  typeof existingPayload.registryMirror === "string"
                    ? existingPayload.registryMirror
                    : "",
                imageDigests: Array.isArray(existingPayload.imageDigests)
                  ? (existingPayload.imageDigests as string[])
                  : [],
              });
        const nextPayload = {
          ...existingPayload,
          manifestDigest,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F31_FEATURE_CODE,
          tenantId,
          id: existing.id,
          reconcileState: nextReconcileState,
          status: nextStatus,
          manifestDigest,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f31Deploy.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            reconcileState: nextReconcileState,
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
          featureCode: F31_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            reconcileState: nextReconcileState,
            status: nextStatus,
            manifestDigest,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF31(updated),
          manifestDigest,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: {
              reconcileState: nextReconcileState,
              status: nextStatus,
              manifestDigest,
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
                message: "Sovereign deployment bundle not found.",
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

      const parsed = f31DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sovereign deployment bundle delete payload.",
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
        const deleted = await runtime.repos.f31Deploy.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Sovereign deployment bundle not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F31_FEATURE_CODE,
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
                message: "Sovereign deployment bundle not found.",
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
