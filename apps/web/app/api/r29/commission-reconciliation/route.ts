import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch16Request,
  extractBatch16TenantId,
  getR29Batch16Runtime,
  type R29Batch16Runtime,
} from "@/lib/r29/batch16/composition-root";
import { reconcileCommissionLedger } from "@/lib/r29/commission-reconciliation/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const entrySchema = z.object({
  partnerId: z.string().min(1).max(120),
  expectedCents: z.number().int().min(0),
  settledCents: z.number().int().min(0),
});

const createReconcileSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  reconcileKey: z.string().min(2).max(120),
  periodKey: z.string().min(4).max(32),
  previousChainHash: z.string().min(8).max(128).default("genesis_00000000"),
  entries: z.array(entrySchema).min(1).max(500),
});

const patchReconcileSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["reconciled", "discrepancy_flagged", "approved", "archived"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF78Handlers(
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
        await runtime.repos.f78CommissionReconcile.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F78", items });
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

      const parsed = createReconcileSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid commission reconciliation payload.",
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
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F78",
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

      const report = reconcileCommissionLedger({
        tenantId,
        periodKey: parsed.data.periodKey,
        previousChainHash: parsed.data.previousChainHash,
        entries: parsed.data.entries,
        signingSecret: runtime.signingSecret,
      });

      const status = report.balanced ? "reconciled" : "discrepancy_flagged";
      const auditChecksum = computeSha256Hex(
        `R29-F78:${tenantId}:${parsed.data.reconcileKey}:${report.ledgerChainHash}`,
      );

      const created = await runtime.repos.f78CommissionReconcile.create({
        tenantId,
        idempotencyKey: idempKey,
        reconcileKey: parsed.data.reconcileKey,
        periodKey: parsed.data.periodKey,
        expectedTotalCents: report.expectedTotalCents,
        settledTotalCents: report.settledTotalCents,
        discrepancyCents: report.discrepancyCents,
        ledgerChainHash: report.ledgerChainHash,
        status,
        payloadJson: { report },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F78",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          reconcileKey: created.reconcileKey,
          discrepancyCents: created.discrepancyCents,
          ledgerChainHash: created.ledgerChainHash,
        },
      });

      const responseBody = {
        feature: "R29-F78",
        item: created,
        report,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F78",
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

      const parsed = patchReconcileSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid commission reconciliation update payload.",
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
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f78CommissionReconcile.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            status: parsed.data.status,
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Reconciliation run not found.",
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
                message: "Reconciliation run version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F78",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: { status: updated.status, version: updated.version },
      });

      return jsonResponse({ feature: "R29-F78", item: updated });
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
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f78CommissionReconcile.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Reconciliation run not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F78",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F78", deleted: true, id });
    },
  };
}

const defaultHandlers = createF78Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
