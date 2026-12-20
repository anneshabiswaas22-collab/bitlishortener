import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch15Request,
  extractBatch15TenantId,
  getR29Batch15Runtime,
  type R29Batch15Runtime,
} from "@/lib/r29/batch15/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  computeTwoTierCommissionSplit,
  validateSubAffiliateTreeEdge,
} from "@/lib/r29/sub-affiliate-network/service";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const createSubAffiliateSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  networkKey: z.string().min(2).max(120),
  parentPartnerId: z.string().min(1).max(120),
  childPartnerId: z.string().min(1).max(120),
  parentSplitBps: z.number().int().min(0).max(5000).default(1000),
  childSplitBps: z.number().int().min(0).max(5000).default(2000),
  sampleGrossSaleCents: z.number().int().min(0).default(10_000),
  status: z.enum(["active", "paused", "archived"]).default("active"),
});

const patchSubAffiliateSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "archived"]).optional(),
  parentSplitBps: z.number().int().min(0).max(5000).optional(),
  childSplitBps: z.number().int().min(0).max(5000).optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF74Handlers(
  runtimeProvider: () => R29Batch15Runtime = getR29Batch15Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch15TenantId(req);
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items =
        await runtime.repos.f74SubAffiliateNetwork.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F74", items });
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

      const parsed = createSubAffiliateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sub-affiliate network payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch15TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const existingRows =
        await runtime.repos.f74SubAffiliateNetwork.listByTenant(tenantId);
      const cycleCheck = validateSubAffiliateTreeEdge({
        existingEdges: existingRows.map((row) => ({
          parentPartnerId: row.parentPartnerId,
          childPartnerId: row.childPartnerId,
        })),
        parentPartnerId: parsed.data.parentPartnerId,
        childPartnerId: parsed.data.childPartnerId,
      });
      if (!cycleCheck.valid) {
        return jsonResponse(
          {
            error: {
              code: "REFERRAL_CYCLE_DETECTED",
              message: cycleCheck.reason ?? "Circular referral is forbidden.",
            },
          },
          422,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F74",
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

      const splitPreview = computeTwoTierCommissionSplit({
        grossSaleCents: parsed.data.sampleGrossSaleCents,
        parentSplitBps: parsed.data.parentSplitBps,
        childSplitBps: parsed.data.childSplitBps,
      });

      const auditChecksum = computeSha256Hex(
        `R29-F74:${tenantId}:${parsed.data.networkKey}:${parsed.data.parentPartnerId}->${parsed.data.childPartnerId}`,
      );

      const created = await runtime.repos.f74SubAffiliateNetwork.create({
        tenantId,
        idempotencyKey: idempKey,
        networkKey: parsed.data.networkKey,
        parentPartnerId: parsed.data.parentPartnerId,
        childPartnerId: parsed.data.childPartnerId,
        parentSplitBps: parsed.data.parentSplitBps,
        childSplitBps: parsed.data.childSplitBps,
        status: parsed.data.status,
        payloadJson: { splitPreview },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F74",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          networkKey: created.networkKey,
          parentPartnerId: created.parentPartnerId,
          childPartnerId: created.childPartnerId,
        },
      });

      const responseBody = {
        feature: "R29-F74",
        item: created,
        splitPreview,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F74",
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

      const parsed = patchSubAffiliateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sub-affiliate update payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch15TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f74SubAffiliateNetwork.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            ...(parsed.data.status ? { status: parsed.data.status } : {}),
            ...(parsed.data.parentSplitBps !== undefined
              ? { parentSplitBps: parsed.data.parentSplitBps }
              : {}),
            ...(parsed.data.childSplitBps !== undefined
              ? { childSplitBps: parsed.data.childSplitBps }
              : {}),
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Sub-affiliate link not found.",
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
                message: "Sub-affiliate link version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F74",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: { status: updated.status, version: updated.version },
      });

      return jsonResponse({ feature: "R29-F74", item: updated });
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch15TenantId(req);
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          {
            error: { code: "MISSING_ID", message: "Query param id required." },
          },
          400,
        );
      }
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f74SubAffiliateNetwork.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Sub-affiliate link not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F74",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F74", deleted: true, id });
    },
  };
}

const defaultHandlers = createF74Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
