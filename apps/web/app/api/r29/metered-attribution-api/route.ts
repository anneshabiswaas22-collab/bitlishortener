import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch16Request,
  extractBatch16TenantId,
  getR29Batch16Runtime,
  type R29Batch16Runtime,
} from "@/lib/r29/batch16/composition-root";
import { computeMeteredUsageBilling } from "@/lib/r29/metered-attribution-api/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const createMeterSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  meterKey: z.string().min(2).max(120),
  planTier: z.enum(["free", "pro", "growth", "enterprise"]).default("free"),
  includedUnits: z.number().int().min(0),
  consumedUnits: z.number().int().min(0).default(0),
  unitOveragePriceMicroCents: z.number().int().min(0).default(0),
  status: z.enum(["active", "paused", "archived"]).default("active"),
});

const patchMeterSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "archived"]).optional(),
  planTier: z.enum(["free", "pro", "growth", "enterprise"]).optional(),
  includedUnits: z.number().int().min(0).optional(),
  consumedUnits: z.number().int().min(0).optional(),
  unitOveragePriceMicroCents: z.number().int().min(0).optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF77Handlers(
  runtimeProvider: () => R29Batch16Runtime = getR29Batch16Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch16TenantId(req);
      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items =
        await runtime.repos.f77MeteredAttributionApi.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F77", items });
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

      const parsed = createMeterSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid metered attribution API payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch16TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F77",
          idempKey,
        );
        if (replay) {
          if (replay.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency-Key reused with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(replay.responseJson, replay.responseCode);
        }
      }

      const metering = computeMeteredUsageBilling({
        planTier: parsed.data.planTier,
        includedUnits: parsed.data.includedUnits,
        consumedUnits: parsed.data.consumedUnits,
        unitOveragePriceMicroCents: parsed.data.unitOveragePriceMicroCents,
      });

      const auditChecksum = computeSha256Hex(
        `R29-F77:${tenantId}:${parsed.data.meterKey}:${metering.planTier}:${metering.consumedUnits}:${metering.overageCents}`,
      );

      const created = await runtime.repos.f77MeteredAttributionApi.create({
        tenantId,
        idempotencyKey: idempKey,
        meterKey: parsed.data.meterKey,
        planTier: metering.planTier,
        includedUnits: metering.includedUnits,
        consumedUnits: metering.consumedUnits,
        overageCents: metering.overageCents,
        status: parsed.data.status,
        payloadJson: { metering },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F77",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          meterKey: created.meterKey,
          planTier: created.planTier,
          includedUnits: created.includedUnits,
          consumedUnits: created.consumedUnits,
          overageCents: created.overageCents,
          softCapExceeded: metering.softCapExceeded,
          hardCapExceeded: metering.hardCapExceeded,
        },
      });

      const responseBody = {
        feature: "R29-F77",
        item: created,
        metering,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F77",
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

      const parsed = patchMeterSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid metered attribution API update payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch16TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const updateData: Record<string, unknown> = {
        updatedBy: auth.principal.actorId,
      };
      if (parsed.data.status !== undefined) {
        updateData.status = parsed.data.status;
      }
      if (parsed.data.planTier !== undefined) {
        updateData.planTier = parsed.data.planTier;
      }
      if (parsed.data.includedUnits !== undefined) {
        updateData.includedUnits = parsed.data.includedUnits;
      }
      if (parsed.data.consumedUnits !== undefined) {
        updateData.consumedUnits = parsed.data.consumedUnits;
      }

      let metering;
      if (
        parsed.data.planTier !== undefined &&
        parsed.data.includedUnits !== undefined &&
        parsed.data.consumedUnits !== undefined
      ) {
        metering = computeMeteredUsageBilling({
          planTier: parsed.data.planTier,
          includedUnits: parsed.data.includedUnits,
          consumedUnits: parsed.data.consumedUnits,
          unitOveragePriceMicroCents:
            parsed.data.unitOveragePriceMicroCents ?? 0,
        });
        updateData.overageCents = metering.overageCents;
        updateData.payloadJson = { metering };
      }

      let updated;
      try {
        updated = await runtime.repos.f77MeteredAttributionApi.updateOptimistic(
          {
            tenantId,
            id: parsed.data.id,
            expectedVersion: parsed.data.expectedVersion,
            data: updateData,
          },
        );
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Metered attribution record not found.",
              },
            },
            404,
          );
        }
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "Metered attribution record version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F77",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: {
          status: updated.status,
          version: updated.version,
          ...(metering ? { overageCents: metering.overageCents } : {}),
        },
      });

      return jsonResponse({
        feature: "R29-F77",
        item: updated,
        ...(metering ? { metering } : {}),
      });
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch16TenantId(req);
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          {
            error: { code: "MISSING_ID", message: "Query param id required." },
          },
          400,
        );
      }
      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f77MeteredAttributionApi.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Metered attribution record not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F77",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F77", deleted: true, id });
    },
  };
}

const defaultHandlers = createF77Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
