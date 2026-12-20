import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch4Request,
  extractBatch4TenantId,
  getR29Batch4Runtime,
  type R29Batch4Runtime,
} from "@/lib/r29/batch4/composition-root";
import type { F20BillingUsageRow } from "@/lib/r29/batch4/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F20_FEATURE_CODE = "R29-F20";
export const F20_ROUTE_KEY =
  "/api/v2/bitlishortener/stripe-usage-metering-self-serve-billing";
export const F20_EVENT_TYPE =
  "com.meridian.r29.stripe_usage_metering_self_serve_billing.v1";

export const PLAN_UNIT_QUOTAS: Record<string, number> = {
  free: 1_000,
  pro: 50_000,
  business: 250_000,
  enterprise: 5_000_000,
};

export const f20CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  meterName: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  planTier: z.enum(["free", "pro", "business", "enterprise"]).default("pro"),
  units: z.number().int().min(1).max(10_000_000),
  unitPriceCents: z.number().int().min(0).max(100_000),
  stripeSignature: z.string().min(16).max(512).optional(),
  stripeTimestamp: z.number().int().positive().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f20UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  planTier: z.enum(["free", "pro", "business", "enterprise"]).optional(),
  billingState: z
    .enum(["recorded", "invoiced", "paid", "disputed", "refunded"])
    .optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const VALID_BILLING_TRANSITIONS: Record<string, string[]> = {
  recorded: ["invoiced", "disputed"],
  invoiced: ["paid", "disputed", "refunded"],
  paid: ["disputed", "refunded"],
  disputed: ["paid", "refunded"],
  refunded: [],
};

export function isValidBillingTransition(
  currentState: string,
  nextState: string,
): boolean {
  if (currentState === nextState) return true;
  const allowed = VALID_BILLING_TRANSITIONS[currentState] ?? [];
  return allowed.includes(nextState);
}

export function computeStripeSignature(
  timestamp: number,
  rawPayload: string,
  signingSecret: string,
): string {
  return createHmac("sha256", signingSecret)
    .update(`${timestamp}.${rawPayload}`)
    .digest("hex");
}

export function verifyStripeWebhookSignature(params: {
  signatureHex: string;
  timestamp: number;
  rawPayload: string;
  signingSecret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): { valid: boolean; reason?: string } {
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? 300;
  if (Math.abs(now - params.timestamp) > tolerance) {
    return { valid: false, reason: "Stripe webhook timestamp outside window." };
  }
  const expected = computeStripeSignature(
    params.timestamp,
    params.rawPayload,
    params.signingSecret,
  );
  const a = Buffer.from(params.signatureHex, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: "Stripe webhook signature mismatch." };
  }
  return { valid: true };
}

export function evaluateUsageQuota(
  planTier: string,
  existingUnits: number,
  addedUnits: number,
): {
  quota: number;
  projectedUnits: number;
  withinQuota: boolean;
  overageUnits: number;
} {
  const quota = PLAN_UNIT_QUOTAS[planTier] ?? PLAN_UNIT_QUOTAS.free;
  const projectedUnits = existingUnits + addedUnits;
  const overageUnits = Math.max(0, projectedUnits - quota);
  return {
    quota,
    projectedUnits,
    withinQuota: overageUnits === 0,
    overageUnits,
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

export function createF20Handlers(
  getRuntime: () => R29Batch4Runtime = getR29Batch4Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch4TenantId(req);
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f20Billing.listByTenant(
          auth.principal.tenantId,
        );
        const totalUnits = rows.reduce((sum, r) => sum + r.units, 0);
        const totalCents = rows.reduce((sum, r) => sum + r.totalCents, 0);
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F20_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows,
            count: rows.length,
            summary: { totalUnits, totalCents },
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
                  : "Failed to list billing usage ledgers.",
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

      const parsed = f20CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F20 billing usage payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch4Request({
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
        if (input.stripeSignature) {
          const timestamp =
            input.stripeTimestamp ?? Math.floor(Date.now() / 1000);
          const canonicalBody = JSON.stringify({
            workspaceId: tenantId,
            meterName: input.meterName,
            units: input.units,
            unitPriceCents: input.unitPriceCents,
          });
          const sigCheck = verifyStripeWebhookSignature({
            signatureHex: input.stripeSignature,
            timestamp,
            rawPayload: canonicalBody,
            signingSecret: runtime.signingSecret,
          });
          if (!sigCheck.valid) {
            return jsonResponse(
              {
                error: {
                  code: "INVALID_STRIPE_SIGNATURE",
                  message: sigCheck.reason ?? "Invalid webhook signature.",
                },
              },
              401,
            );
          }
        }

        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F20_ROUTE_KEY,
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

        const existingRows =
          await runtime.repos.f20Billing.listByTenant(tenantId);
        const existingUnits = existingRows
          .filter((r) => r.meterName === input.meterName)
          .reduce((sum, r) => sum + r.units, 0);
        const quotaEval = evaluateUsageQuota(
          input.planTier,
          existingUnits,
          input.units,
        );
        const totalCents = input.units * input.unitPriceCents;

        const payloadJson = {
          quotaEvaluation: quotaEval,
          webhookVerified: Boolean(input.stripeSignature),
          metadata: input.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          feature: F20_FEATURE_CODE,
          tenantId,
          meterName: input.meterName,
          planTier: input.planTier,
          units: input.units,
          totalCents,
        });

        const created: F20BillingUsageRow =
          await runtime.repos.f20Billing.create({
            tenantId,
            idempotencyKey: idempotencyKey ?? null,
            meterName: input.meterName,
            planTier: input.planTier,
            units: input.units,
            unitPriceCents: input.unitPriceCents,
            totalCents,
            billingState: "recorded",
            status: "active",
            payloadJson,
            auditChecksum,
            version: 1,
            createdBy: auth.principal.actorId,
            updatedBy: auth.principal.actorId,
          });

        const event = buildCloudEventEnvelope({
          type: F20_EVENT_TYPE,
          source: F20_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            meterName: created.meterName,
            planTier: created.planTier,
            units: created.units,
            totalCents: created.totalCents,
            withinQuota: quotaEval.withinQuota,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F20_FEATURE_CODE,
          entityId: created.id,
          action: "billing.usage_recorded",
          actorId: auth.principal.actorId,
          payload: {
            meterName: created.meterName,
            units: created.units,
            totalCents: created.totalCents,
            overageUnits: quotaEval.overageUnits,
          },
        });

        const responseBody = {
          feature: F20_FEATURE_CODE,
          tenantId,
          item: created,
          quotaEvaluation: quotaEval,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F20_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: sha256Canonical({
              meterName: input.meterName,
              units: input.units,
              totalCents,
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
                  : "Failed to record billing usage.",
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

      const parsed = f20UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F20 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f20Billing.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Billing ledger entry not found for tenant.",
              },
            },
            404,
          );
        }

        const nextBillingState = input.billingState ?? current.billingState;
        if (!isValidBillingTransition(current.billingState, nextBillingState)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Cannot transition billing state from ${current.billingState} to ${nextBillingState}.`,
              },
            },
            422,
          );
        }

        const nextPlanTier = input.planTier ?? current.planTier;
        const nextStatus = input.status ?? current.status;
        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const nextPayload = {
          ...currentPayload,
          metadata: input.metadata ?? currentPayload.metadata ?? {},
        };
        const nextAuditChecksum = sha256Canonical({
          feature: F20_FEATURE_CODE,
          tenantId,
          meterName: current.meterName,
          planTier: nextPlanTier,
          billingState: nextBillingState,
          status: nextStatus,
        });

        const updated = await runtime.repos.f20Billing.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            planTier: nextPlanTier,
            billingState: nextBillingState,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum: nextAuditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F20_FEATURE_CODE,
          entityId: updated.id,
          action: "billing.update",
          actorId: auth.principal.actorId,
          payload: {
            planTier: updated.planTier,
            billingState: updated.billingState,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F20_FEATURE_CODE, tenantId, item: updated },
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
                  : "Failed to update billing ledger.",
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
      const requestedTenantId = extractBatch4TenantId(req);
      const auth = await authorizeBatch4Request({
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
        await runtime.repos.f20Billing.deleteById(auth.principal.tenantId, id);
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F20_FEATURE_CODE,
          entityId: id,
          action: "billing.delete",
          actorId: auth.principal.actorId,
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F20_FEATURE_CODE, deleted: true, id },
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
                  : "Failed to delete billing ledger.",
            },
          },
          500,
        );
      }
    },
  };
}
