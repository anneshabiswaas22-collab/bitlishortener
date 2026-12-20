import { z } from "zod";
import {
  signPayloadHmacSha256,
  verifyPayloadHmacSha256,
} from "@/lib/auth/fail-closed-guard";
import {
  authorizeR29Request,
  extractRequestedTenantId,
  getR29Batch1Runtime,
  type R29Batch1Runtime,
} from "@/lib/r29/shared/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
  type F05StateRow,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
  validateDagKahn,
  type DagEdge,
  type DagNode,
} from "@/lib/r29/shared/resilience";

export const F05_FEATURE_CODE = "R29-F05";
export const F05_ROUTE_KEY =
  "/api/v2/bitlishortener/affiliate-partner-commission-tracking";
export const F05_EVENT_TYPE =
  "com.meridian.r29.affiliate_partner_commission_tracking.v1";

const ruleDagNodeSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(["tier_threshold", "geo_bonus", "cap_guard", "payout_calc"]),
  weight: z.number().min(0).max(10_000).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

const ruleDagEdgeSchema = z.object({
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
});

export const f05CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  programName: z.string().min(1).max(160),
  partnerId: z.string().min(1).max(128),
  commissionBps: z.number().int().min(1).max(9500),
  currency: z
    .string()
    .length(3)
    .regex(/^[A-Z]{3}$/)
    .default("USD"),
  grossSaleCents: z.number().int().min(0).max(100_000_000).default(0),
  ruleDagNodes: z.array(ruleDagNodeSchema).min(1).max(64),
  ruleDagEdges: z.array(ruleDagEdgeSchema).max(256).default([]),
  status: z.enum(["active", "paused", "frozen"]).default("active"),
});

export const f05UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  commissionBps: z.number().int().min(1).max(9500).optional(),
  accrueGrossSaleCents: z.number().int().min(0).max(100_000_000).optional(),
  ruleDagNodes: z.array(ruleDagNodeSchema).min(1).max(64).optional(),
  ruleDagEdges: z.array(ruleDagEdgeSchema).max(256).optional(),
  status: z.enum(["active", "paused", "frozen"]).optional(),
});

export interface CommissionEvaluationResult {
  topologicalOrder: string[];
  ruleDigestSha256: string;
  commissionCents: number;
  boundarySignature: string;
}

export function evaluateCommissionRuleDag(params: {
  tenantId: string;
  partnerId: string;
  commissionBps: number;
  grossSaleCents: number;
  ruleDagNodes: DagNode[];
  ruleDagEdges: DagEdge[];
  signingSecret: string;
}):
  | { ok: true; evaluation: CommissionEvaluationResult }
  | { ok: false; error: string } {
  const dag = validateDagKahn(
    params.ruleDagNodes,
    params.ruleDagEdges,
    64,
    256,
  );
  if (!dag.valid) {
    return { ok: false, error: dag.error || "Invalid commission rule DAG." };
  }

  let effectiveBps = params.commissionBps;
  let maxCapCents: number | null = null;

  for (const nodeId of dag.topologicalOrder) {
    const node = params.ruleDagNodes.find((n) => n.id === nodeId);
    if (!node) continue;
    if (node.kind === "geo_bonus" && typeof node.weight === "number") {
      effectiveBps = Math.min(9500, effectiveBps + Math.floor(node.weight));
    }
    if (
      node.kind === "cap_guard" &&
      node.config &&
      typeof node.config.maxCents === "number"
    ) {
      maxCapCents = Math.max(0, Math.floor(node.config.maxCents));
    }
  }

  let commissionCents = Math.round(
    (params.grossSaleCents * effectiveBps) / 10_000,
  );
  if (maxCapCents !== null && commissionCents > maxCapCents) {
    commissionCents = maxCapCents;
  }

  const ruleDigestSha256 = sha256Canonical({
    tenantId: params.tenantId,
    partnerId: params.partnerId,
    commissionBps: params.commissionBps,
    order: dag.topologicalOrder,
    nodes: params.ruleDagNodes,
    edges: params.ruleDagEdges,
  });

  const boundarySignature = signPayloadHmacSha256(
    `${ruleDigestSha256}:${commissionCents}`,
    params.signingSecret,
  );

  if (
    !verifyPayloadHmacSha256(
      `${ruleDigestSha256}:${commissionCents}`,
      boundarySignature,
      params.signingSecret,
    )
  ) {
    return {
      ok: false,
      error: "Fail-closed cryptographic boundary verification failed.",
    };
  }

  return {
    ok: true,
    evaluation: {
      topologicalOrder: dag.topologicalOrder,
      ruleDigestSha256,
      commissionCents,
      boundarySignature,
    },
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function serializeF05(row: F05StateRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    programName: row.programName,
    partnerId: row.partnerId,
    commissionBps: row.commissionBps,
    currency: row.currency,
    ruleDagNodes: row.ruleDagNodesJson,
    ruleDagEdges: row.ruleDagEdgesJson,
    ruleDigestSha256: row.ruleDigestSha256,
    totalAccruedCents: row.totalAccruedCents,
    lastLedgerHash: row.lastLedgerHash,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createF05Handlers(
  runtimeProvider: () => R29Batch1Runtime = () => getR29Batch1Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      const requestedTenantId = extractRequestedTenantId(req);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      try {
        const items = await runtime.repos.f05.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F05_FEATURE_CODE,
          items: items.map(serializeF05),
          latencyMs: Math.max(0, Date.now() - startedAt),
          circuitState: runtime.circuitBreaker.getState(
            auth.principal.tenantId,
          ),
        });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Unexpected error",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractRequestedTenantId(req, bodyTenant);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f05CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F05 payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim();
      const requestHash = sha256Canonical(parsed.data);
      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          auth.principal.tenantId,
          F05_ROUTE_KEY,
          idempKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency-Key reused with different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(existing.responseJson, existing.responseCode, {
            "X-Idempotent-Replay": "true",
          });
        }
      }

      const evalResult = evaluateCommissionRuleDag({
        tenantId: auth.principal.tenantId,
        partnerId: parsed.data.partnerId,
        commissionBps: parsed.data.commissionBps,
        grossSaleCents: parsed.data.grossSaleCents,
        ruleDagNodes: parsed.data.ruleDagNodes,
        ruleDagEdges: parsed.data.ruleDagEdges,
        signingSecret: runtime.signingSecret,
      });

      if (!evalResult.ok) {
        return jsonResponse(
          {
            error: {
              code: "RULE_DAG_INVALID",
              message: evalResult.error,
            },
          },
          400,
        );
      }

      try {
        const ledgerEntry = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F05_FEATURE_CODE,
          entityId: `${parsed.data.programName}:${parsed.data.partnerId}`,
          actorId: auth.principal.actorId,
          action: "ACCRUE_COMMISSION_INIT",
          amountCents: evalResult.evaluation.commissionCents,
          payload: {
            partnerId: parsed.data.partnerId,
            grossSaleCents: parsed.data.grossSaleCents,
            commissionCents: evalResult.evaluation.commissionCents,
            ruleDigestSha256: evalResult.evaluation.ruleDigestSha256,
            boundarySignature: evalResult.evaluation.boundarySignature,
          },
        });

        const created = await runtime.repos.f05.create({
          tenantId: auth.principal.tenantId,
          programName: parsed.data.programName,
          partnerId: parsed.data.partnerId,
          commissionBps: parsed.data.commissionBps,
          currency: parsed.data.currency,
          ruleDagNodesJson: parsed.data.ruleDagNodes,
          ruleDagEdgesJson: parsed.data.ruleDagEdges,
          ruleDigestSha256: evalResult.evaluation.ruleDigestSha256,
          totalAccruedCents: evalResult.evaluation.commissionCents,
          lastLedgerHash: ledgerEntry.entryHash,
          status: parsed.data.status,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F05_EVENT_TYPE,
          source: F05_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            partnerId: created.partnerId,
            commissionCents: evalResult.evaluation.commissionCents,
            ruleDigestSha256: created.ruleDigestSha256,
            ledgerHash: ledgerEntry.entryHash,
            prevLedgerHash: ledgerEntry.prevHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F05_FEATURE_CODE,
          item: serializeF05(created),
          evaluation: evalResult.evaluation,
          ledger: {
            id: ledgerEntry.id,
            prevHash: ledgerEntry.prevHash,
            entryHash: ledgerEntry.entryHash,
            amountCents: ledgerEntry.amountCents,
          },
          event,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F05_ROUTE_KEY,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        return jsonResponse(responseBody, 201);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message: err instanceof Error ? err.message : "Create failed",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractRequestedTenantId(req, bodyTenant);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f05UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F05 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f05.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const nextBps = parsed.data.commissionBps ?? current.commissionBps;
        const nextNodes = (parsed.data.ruleDagNodes ??
          current.ruleDagNodesJson) as DagNode[];
        const nextEdges = (parsed.data.ruleDagEdges ??
          current.ruleDagEdgesJson) as DagEdge[];
        const saleDelta = parsed.data.accrueGrossSaleCents ?? 0;

        const evalResult = evaluateCommissionRuleDag({
          tenantId: auth.principal.tenantId,
          partnerId: current.partnerId,
          commissionBps: nextBps,
          grossSaleCents: saleDelta,
          ruleDagNodes: nextNodes,
          ruleDagEdges: nextEdges,
          signingSecret: runtime.signingSecret,
        });
        if (!evalResult.ok) {
          return jsonResponse(
            {
              error: {
                code: "RULE_DAG_INVALID",
                message: evalResult.error,
              },
            },
            400,
          );
        }

        const ledgerEntry = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F05_FEATURE_CODE,
          entityId: current.id,
          actorId: auth.principal.actorId,
          action:
            saleDelta > 0
              ? "ACCRUE_COMMISSION_DELTA"
              : "UPDATE_COMMISSION_PROGRAM",
          amountCents: evalResult.evaluation.commissionCents,
          payload: {
            saleDelta,
            commissionDeltaCents: evalResult.evaluation.commissionCents,
            ruleDigestSha256: evalResult.evaluation.ruleDigestSha256,
          },
        });

        const updated = await runtime.repos.f05.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            commissionBps: nextBps,
            ruleDagNodesJson: nextNodes,
            ruleDagEdgesJson: nextEdges,
            ruleDigestSha256: evalResult.evaluation.ruleDigestSha256,
            totalAccruedCents:
              current.totalAccruedCents + evalResult.evaluation.commissionCents,
            lastLedgerHash: ledgerEntry.entryHash,
            status: parsed.data.status ?? current.status,
            updatedBy: auth.principal.actorId,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        return jsonResponse({
          feature: F05_FEATURE_CODE,
          item: serializeF05(updated),
          ledger: {
            id: ledgerEntry.id,
            prevHash: ledgerEntry.prevHash,
            entryHash: ledgerEntry.entryHash,
            amountCents: ledgerEntry.amountCents,
          },
          latencyMs: Math.max(0, Date.now() - startedAt),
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
            { error: { code: "NOT_FOUND", message: err.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message: err instanceof Error ? err.message : "Update failed",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractRequestedTenantId(req);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const url = new URL(req.url);
      const id = (url.searchParams.get("id") || "").trim();
      if (!id) {
        return jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Missing id param." } },
          400,
        );
      }

      const deleted = await runtime.repos.f05.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Affiliate commission program not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: F05_FEATURE_CODE,
        entityId: id,
        actorId: auth.principal.actorId,
        action: "DELETE_COMMISSION_PROGRAM",
        payload: { deleted: true },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse({ feature: F05_FEATURE_CODE, deleted: true, id });
    },
  };
}
