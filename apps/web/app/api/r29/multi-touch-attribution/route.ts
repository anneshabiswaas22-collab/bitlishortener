import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch10Request,
  extractBatch10TenantId,
  getR29Batch10Runtime,
  type R29Batch10Runtime,
} from "@/lib/r29/batch10/composition-root";
import {
  evaluateMultiTouchAttribution,
  type AttributionModelType,
} from "@/lib/r29/multi-touch-attribution/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const touchpointSchema = z.object({
  channel: z.string().min(1).max(64),
  hoursBeforeConversion: z.number().min(0),
  weight: z.number().positive().optional(),
});

const createMtaSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  modelKey: z.string().min(2).max(120),
  attributionModel: z
    .enum(["linear", "time_decay", "shapley"])
    .default("shapley"),
  halfLifeHours: z.number().int().min(1).max(2160).default(168),
  bayesianPrior: z.number().min(0).max(0.5).default(0.1),
  totalRevenueCents: z.number().int().nonnegative().default(100_000),
  touchpoints: z.array(touchpointSchema).default([]),
});

const patchMtaSchema = z.object({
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

export function createF47Handlers(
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

      const items = await runtime.repos.f47MultiTouch.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F47",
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

      const parsed = createMtaSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid multi-touch attribution payload.",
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

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F47",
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

      const evaluation = evaluateMultiTouchAttribution({
        tenantId,
        model: parsed.data.attributionModel as AttributionModelType,
        touchpoints: parsed.data.touchpoints,
        totalRevenueCents: parsed.data.totalRevenueCents,
        halfLifeHours: parsed.data.halfLifeHours,
        bayesianPrior: parsed.data.bayesianPrior,
      });

      const payloadJson = { evaluation };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f47MultiTouch.create({
        tenantId,
        idempotencyKey: idempKey,
        modelKey: parsed.data.modelKey,
        attributionModel: parsed.data.attributionModel,
        halfLifeHours: parsed.data.halfLifeHours,
        bayesianPrior: parsed.data.bayesianPrior,
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F47",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "mta.model_created",
        amountCents: parsed.data.totalRevenueCents,
        payload: {
          modelKey: created.modelKey,
          attributionModel: created.attributionModel,
          anonymizedGraphHash: evaluation.anonymizedGraphHash,
        },
      });

      const responseBody = {
        feature: "R29-F47",
        item: created,
        evaluation,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F47",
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

      const parsed = patchMtaSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid multi-touch patch payload.",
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
        updated = await runtime.repos.f47MultiTouch.updateOptimistic({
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

      return jsonResponse({ feature: "R29-F47", item: updated }, 200);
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

      const deleted = await runtime.repos.f47MultiTouch.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "MTA model not found." } },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F47", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF47Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
