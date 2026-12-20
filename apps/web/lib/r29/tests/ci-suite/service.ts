import { z } from "zod";
import {
  authorizeBatch3Request,
  extractBatch3TenantId,
  getR29Batch3Runtime,
  type R29Batch3Runtime,
} from "@/lib/r29/batch3/composition-root";
import type { F15CiSnapshotRow } from "@/lib/r29/batch3/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F15_FEATURE_CODE = "R29-F15";
export const F15_ROUTE_KEY =
  "/api/v2/bitlishortener/automated-contract-load-regression-ci-suite";
export const F15_EVENT_TYPE =
  "com.meridian.r29.automated_contract_load_regression_ci_suite.v1";

export const f15EndpointContractSchema = z.object({
  path: z.string().min(1).max(256),
  method: z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]),
  schemaHash: z.string().min(4).max(128),
});

export const f15IdorCaseSchema = z.object({
  actorTenantId: z.string().min(1).max(128),
  targetTenantId: z.string().min(1).max(128),
  observedStatus: z.number().int().min(100).max(599),
});

export const f15CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  suiteName: z.string().min(1).max(160),
  contractEndpoints: z.array(f15EndpointContractSchema).max(100).default([]),
  baselineHashes: z.record(z.string(), z.string()).optional(),
  idorCases: z.array(f15IdorCaseSchema).max(200).default([]),
  status: z.enum(["active", "paused"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f15UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface CiQualityEvaluation {
  gateVerdict: "passed" | "failed";
  driftCount: number;
  driftedEndpoints: string[];
  idorFailures: number;
  summaryChecksum: string;
}

export function evaluateCiQualityGate(params: {
  contractEndpoints: Array<{
    path: string;
    method: string;
    schemaHash: string;
  }>;
  baselineHashes?: Record<string, string>;
  idorCases: Array<{
    actorTenantId: string;
    targetTenantId: string;
    observedStatus: number;
  }>;
}): CiQualityEvaluation {
  const driftedEndpoints: string[] = [];
  const baseline = params.baselineHashes ?? {};

  for (let i = 0; i < params.contractEndpoints.length; i += 1) {
    const ep = params.contractEndpoints[i];
    const key = `${ep.method} ${ep.path}`;
    const expected = baseline[key];
    if (expected && expected !== ep.schemaHash) {
      driftedEndpoints.push(key);
    }
  }

  let idorFailures = 0;
  for (let i = 0; i < params.idorCases.length; i += 1) {
    const c = params.idorCases[i];
    const isCrossTenant = c.actorTenantId !== c.targetTenantId;
    if (
      isCrossTenant &&
      c.observedStatus !== 403 &&
      c.observedStatus !== 404 &&
      c.observedStatus !== 401
    ) {
      idorFailures += 1;
    }
  }

  const gateVerdict =
    driftedEndpoints.length === 0 && idorFailures === 0 ? "passed" : "failed";

  return {
    gateVerdict,
    driftCount: driftedEndpoints.length,
    driftedEndpoints,
    idorFailures,
    summaryChecksum: sha256Canonical({
      gateVerdict,
      driftedEndpoints,
      idorFailures,
    }),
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

export function createF15Handlers(
  getRuntime: () => R29Batch3Runtime = getR29Batch3Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f15Ci.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F15_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows,
            count: rows.length,
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to list CI snapshots",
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

      const parsed = f15CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F15 CI quality suite payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(input);

      if (idempotencyKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          F15_ROUTE_KEY,
          idempotencyKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message:
                    "Idempotency-Key already used with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(
            {
              ...(existing.responseJson as Record<string, unknown>),
              idempotentReplay: true,
            },
            existing.responseCode,
          );
        }
      }

      const evaluation = evaluateCiQualityGate({
        contractEndpoints: input.contractEndpoints,
        baselineHashes: input.baselineHashes,
        idorCases: input.idorCases,
      });

      const created: F15CiSnapshotRow = await runtime.repos.f15Ci.create({
        tenantId,
        idempotencyKey,
        suiteName: input.suiteName,
        gateVerdict: evaluation.gateVerdict,
        driftCount: evaluation.driftCount,
        status: input.status,
        payloadJson: {
          contractEndpoints: input.contractEndpoints,
          evaluation,
          metadata: input.metadata ?? {},
        },
        auditChecksum: evaluation.summaryChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      const event = buildCloudEventEnvelope({
        type: F15_EVENT_TYPE,
        source: F15_ROUTE_KEY,
        subject: created.id,
        tenantId,
        data: {
          id: created.id,
          suiteName: created.suiteName,
          gateVerdict: evaluation.gateVerdict,
          driftCount: evaluation.driftCount,
          idorFailures: evaluation.idorFailures,
        },
        signingSecret: runtime.signingSecret,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: F15_FEATURE_CODE,
        action: "CREATE_CI_QUALITY_SNAPSHOT",
        actorId: auth.principal.actorId,
        entityId: created.id,
        payload: {
          suiteName: created.suiteName,
          gateVerdict: evaluation.gateVerdict,
          driftCount: evaluation.driftCount,
        },
      });

      const responsePayload = {
        feature: F15_FEATURE_CODE,
        item: created,
        evaluation,
        event,
      };

      if (idempotencyKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: F15_ROUTE_KEY,
          idempKey: idempotencyKey,
          requestHash,
          responseCode: 201,
          responseJson: responsePayload,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responsePayload, 201);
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

      const parsed = f15UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F15 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const updated = await runtime.repos.f15Ci.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            ...(input.status ? { status: input.status } : {}),
            updatedBy: auth.principal.actorId,
            auditChecksum: sha256Canonical({
              id: input.id,
              status: input.status ?? "active",
              version: input.expectedVersion + 1,
            }),
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F15_FEATURE_CODE,
          action: "UPDATE_CI_QUALITY_SNAPSHOT",
          actorId: auth.principal.actorId,
          entityId: updated.id,
          payload: { status: updated.status, version: updated.version },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ feature: F15_FEATURE_CODE, item: updated }, 200);
      } catch (error) {
        if (error instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: error.message } },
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
              message: "Failed to update CI quality snapshot.",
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
      const requestedTenantId = extractBatch3TenantId(req);

      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Query id is required." } },
          400,
        );
      }

      const deleted = await runtime.repos.f15Ci.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "CI snapshot not found." } },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: F15_FEATURE_CODE,
        action: "DELETE_CI_QUALITY_SNAPSHOT",
        actorId: auth.principal.actorId,
        entityId: id,
        payload: { deleted: true },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse(
        { feature: F15_FEATURE_CODE, deleted: true, id },
        200,
      );
    },
  };
}
