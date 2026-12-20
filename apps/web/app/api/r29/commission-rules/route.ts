import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch12Request,
  extractBatch12TenantId,
  getR29Batch12Runtime,
  type R29Batch12Runtime,
} from "@/lib/r29/batch12/composition-root";
import {
  evaluateCommissionRule,
  type CommissionRuleType,
} from "@/lib/r29/commission-rules/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const createRuleSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  ruleKey: z.string().min(2).max(120),
  ruleType: z
    .enum(["flat", "tiered_recurring", "lifetime", "milestone_bounty"])
    .default("tiered_recurring"),
  baseRateBps: z.number().int().min(100).max(5000).default(2000),
  recurringMonths: z.number().int().min(1).max(120).default(12),
  bountyCents: z.number().int().nonnegative().default(0),
  simulatedMonthlyRevenueCents: z.number().int().positive().default(100_000),
  tiers: z
    .array(
      z.object({
        minRevenueCents: z.number().int().nonnegative(),
        rateBps: z.number().int().min(100).max(6000),
      }),
    )
    .max(10)
    .optional(),
});

const patchRuleSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "archived"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF57Handlers(
  runtimeProvider: () => R29Batch12Runtime = () => getR29Batch12Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f57CommissionRules.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F57",
        tenantId: auth.principal.tenantId,
        items,
      });
    },

    async POST(req: Request): Promise<Response> {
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

      const parsed = createRuleSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid commission rule payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req, parsed.data.workspaceId),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F57",
          idempKey,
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
          return jsonResponse(existing.responseJson, existing.responseCode);
        }
      }

      const simulation = evaluateCommissionRule({
        tenantId,
        ruleKey: parsed.data.ruleKey,
        ruleType: parsed.data.ruleType as CommissionRuleType,
        baseRateBps: parsed.data.baseRateBps,
        tiers: parsed.data.tiers,
        recurringMonths: parsed.data.recurringMonths,
        bountyCents: parsed.data.bountyCents,
        simulatedMonthlyRevenueCents: parsed.data.simulatedMonthlyRevenueCents,
      });

      const payloadJson = {
        tiers: parsed.data.tiers ?? [],
        simulation,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f57CommissionRules.create({
        tenantId,
        idempotencyKey: idempKey,
        ruleKey: parsed.data.ruleKey,
        ruleType: parsed.data.ruleType,
        baseRateBps: parsed.data.baseRateBps,
        recurringMonths: parsed.data.recurringMonths,
        snapshotHash: simulation.snapshotHash,
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F57",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "commission_rule.created",
        amountCents: simulation.totalProjectedPayoutCents,
        payload: {
          ruleKey: created.ruleKey,
          effectiveRateBps: simulation.effectiveRateBps,
          snapshotHash: simulation.snapshotHash,
        },
      });

      const responseBody = {
        feature: "R29-F57",
        item: created,
        simulation,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F57",
          idempKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      return jsonResponse(responseBody, 201);
    },

    async PATCH(req: Request): Promise<Response> {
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

      const parsed = patchRuleSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid commission rule patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req, parsed.data.workspaceId),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f57CommissionRules.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            status: parsed.data.status,
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: err.message } },
            409,
          );
        }
        throw err;
      }

      return jsonResponse({ feature: "R29-F57", item: updated }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Missing query param id." } },
          400,
        );
      }

      const auth = await authorizeBatch12Request({
        req,
        requestedTenantId: extractBatch12TenantId(req),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f57CommissionRules.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: { code: "NOT_FOUND", message: "Commission rule not found." },
          },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F57", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF57Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
