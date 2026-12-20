import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch10Request,
  extractBatch10TenantId,
  getR29Batch10Runtime,
  type R29Batch10Runtime,
} from "@/lib/r29/batch10/composition-root";
import {
  signCompiledRuleset,
  validateRoutingDag,
  type SmartRoutingRule,
} from "@/lib/r29/smart-routing/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const routingRuleSchema = z.object({
  id: z.string().min(1).max(64),
  countryCodes: z.array(z.string().min(2).max(3)).optional(),
  deviceTypes: z.array(z.enum(["mobile", "desktop", "tablet"])).optional(),
  osList: z
    .array(z.enum(["ios", "android", "macos", "windows", "linux"]))
    .optional(),
  startHourUtc: z.number().int().min(0).max(23).optional(),
  endHourUtc: z.number().int().min(0).max(23).optional(),
  targetUrl: z.string().url(),
  nextRuleId: z.string().min(1).max(64).optional(),
});

const createRoutingSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  rulesetKey: z.string().min(2).max(120),
  defaultUrl: z.string().url(),
  rules: z.array(routingRuleSchema).default([]),
});

const patchRoutingSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF50Handlers(
  runtimeProvider: () => R29Batch10Runtime = () => getR29Batch10Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch10Request({
        req,
        requestedTenantId: extractBatch10TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f50SmartRouting.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F50",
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

      const parsed = createRoutingSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid smart routing ruleset payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch10Request({
        req,
        requestedTenantId: extractBatch10TenantId(req, parsed.data.workspaceId),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const dag = validateRoutingDag(parsed.data.rules as SmartRoutingRule[]);
      if (!dag.valid) {
        return jsonResponse(
          {
            error: {
              code: "ROUTING_CYCLE_DETECTED",
              message: `Routing loop detected in DAG: ${dag.cycleNodes.join(" -> ")}`,
              cycleNodes: dag.cycleNodes,
            },
          },
          422,
        );
      }

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F50",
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

      const rulesetSignature = signCompiledRuleset({
        tenantId,
        rulesetKey: parsed.data.rulesetKey,
        defaultUrl: parsed.data.defaultUrl,
        rules: parsed.data.rules as SmartRoutingRule[],
        signingSecret: runtime.signingSecret,
      });

      const payloadJson = {
        rules: parsed.data.rules,
        dagVerified: true,
        rulesetSignature,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f50SmartRouting.create({
        tenantId,
        idempotencyKey: idempKey,
        rulesetKey: parsed.data.rulesetKey,
        defaultUrl: parsed.data.defaultUrl,
        dagVerified: true,
        ipStorageMode: "none_gdpr",
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F50",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "routing.ruleset_saved",
        amountCents: 0,
        payload: {
          rulesetKey: created.rulesetKey,
          ruleCount: parsed.data.rules.length,
          dagVerified: true,
        },
      });

      const responseBody = {
        feature: "R29-F50",
        item: created,
        dag,
        rulesetSignature,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F50",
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

      const parsed = patchRoutingSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid smart routing patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch10Request({
        req,
        requestedTenantId: extractBatch10TenantId(req, parsed.data.workspaceId),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f50SmartRouting.updateOptimistic({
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

      return jsonResponse({ feature: "R29-F50", item: updated }, 200);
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

      const auth = await authorizeBatch10Request({
        req,
        requestedTenantId: extractBatch10TenantId(req),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f50SmartRouting.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Smart routing ruleset not found.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F50", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF50Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
