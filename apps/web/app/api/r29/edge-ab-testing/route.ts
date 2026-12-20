import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch11Request,
  extractBatch11TenantId,
  getR29Batch11Runtime,
  type R29Batch11Runtime,
} from "@/lib/r29/batch11/composition-root";
import {
  evaluateBayesianAbStats,
  evaluateSampleRatioMismatch,
} from "@/lib/r29/edge-ab-testing/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const createAbSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  experimentKey: z.string().min(2).max(120),
  controlUrl: z.string().url(),
  variantUrl: z.string().url(),
  trafficSplitBps: z.number().int().min(100).max(9900).default(5000),
  controlExposures: z.number().int().nonnegative().default(0),
  controlConversions: z.number().int().nonnegative().default(0),
  variantExposures: z.number().int().nonnegative().default(0),
  variantConversions: z.number().int().nonnegative().default(0),
});

const patchAbSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "concluded"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF51Handlers(
  runtimeProvider: () => R29Batch11Runtime = () => getR29Batch11Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch11Request({
        req,
        requestedTenantId: extractBatch11TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f51AbTesting.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F51",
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

      const parsed = createAbSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid edge A/B experiment payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch11Request({
        req,
        requestedTenantId: extractBatch11TenantId(req, parsed.data.workspaceId),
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
          "R29-F51",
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

      const srm = evaluateSampleRatioMismatch({
        controlExposures: parsed.data.controlExposures,
        variantExposures: parsed.data.variantExposures,
        trafficSplitBps: parsed.data.trafficSplitBps,
      });
      const bayesian = evaluateBayesianAbStats({
        controlExposures: parsed.data.controlExposures,
        controlConversions: parsed.data.controlConversions,
        variantExposures: parsed.data.variantExposures,
        variantConversions: parsed.data.variantConversions,
      });

      const payloadJson = { srm, bayesian };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f51AbTesting.create({
        tenantId,
        idempotencyKey: idempKey,
        experimentKey: parsed.data.experimentKey,
        controlUrl: parsed.data.controlUrl,
        variantUrl: parsed.data.variantUrl,
        trafficSplitBps: parsed.data.trafficSplitBps,
        srmAlerted: srm.srmAlerted,
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F51",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "ab_experiment.created",
        amountCents: 0,
        payload: {
          experimentKey: created.experimentKey,
          srmAlerted: srm.srmAlerted,
          winner: bayesian.winner,
        },
      });

      const responseBody = {
        feature: "R29-F51",
        item: created,
        srm,
        bayesian,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F51",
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

      const parsed = patchAbSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid edge A/B patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch11Request({
        req,
        requestedTenantId: extractBatch11TenantId(req, parsed.data.workspaceId),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f51AbTesting.updateOptimistic({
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

      return jsonResponse({ feature: "R29-F51", item: updated }, 200);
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

      const auth = await authorizeBatch11Request({
        req,
        requestedTenantId: extractBatch11TenantId(req),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f51AbTesting.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: { code: "NOT_FOUND", message: "A/B experiment not found." },
          },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F51", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF51Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
