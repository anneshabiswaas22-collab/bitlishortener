import { z } from "zod";
import {
  authorizeBatch14Request,
  extractBatch14TenantId,
  getR29Batch14Runtime,
  type R29Batch14Runtime,
} from "@/lib/r29/batch14/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";
import {
  evaluateMarketplaceEligibility,
  rankMarketplacePrograms,
} from "@/lib/r29/affiliate-marketplace/service";

const createMarketplaceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  programKey: z.string().min(2).max(120),
  nicheTag: z.string().min(1).max(80),
  verifiedGmvCents: z.number().int().min(0).default(0),
  minPayoutRating: z.number().min(0).max(5).default(4.0),
  optInEnabled: z.boolean().default(true),
  status: z.enum(["active", "paused", "draft", "archived"]).default("active"),
});

const patchMarketplaceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  nicheTag: z.string().min(1).max(80).optional(),
  verifiedGmvCents: z.number().int().min(0).optional(),
  minPayoutRating: z.number().min(0).max(5).optional(),
  optInEnabled: z.boolean().optional(),
  status: z.enum(["active", "paused", "draft", "archived"]).optional(),
});

const deleteMarketplaceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1).optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF67Handlers(
  runtimeProvider: () => R29Batch14Runtime = () => getR29Batch14Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      if (id) {
        const item = await runtime.repos.f67AffiliateMarketplace.findById(
          auth.principal.tenantId,
          id,
        );
        if (!item) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Affiliate marketplace program not found.",
              },
            },
            404,
          );
        }
        return jsonResponse({
          feature: "R29-F67",
          tenantId: auth.principal.tenantId,
          item,
        });
      }

      const rawItems = await runtime.repos.f67AffiliateMarketplace.listByTenant(
        auth.principal.tenantId,
      );
      const targetNiche =
        url.searchParams.get("niche")?.trim() ||
        url.searchParams.get("targetNiche")?.trim() ||
        "";
      const items = targetNiche
        ? rankMarketplacePrograms({ programs: rawItems, targetNiche })
        : rawItems;

      return jsonResponse({
        feature: "R29-F67",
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

      const parsed = createMarketplaceSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid affiliate marketplace payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const eligibility = evaluateMarketplaceEligibility({
        verifiedGmvCents: parsed.data.verifiedGmvCents,
        minPayoutRating: parsed.data.minPayoutRating,
        optInEnabled: parsed.data.optInEnabled,
        nicheTag: parsed.data.nicheTag,
      });

      if (!eligibility.eligible) {
        return jsonResponse(
          {
            error: {
              code: "MARKETPLACE_INELIGIBLE",
              message: eligibility.reason,
            },
            feature: "R29-F67",
            eligibility,
          },
          422,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F67",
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

      const payloadJson = {
        eligibility,
        nicheTag: parsed.data.nicheTag,
        verifiedGmvCents: parsed.data.verifiedGmvCents,
        minPayoutRating: parsed.data.minPayoutRating,
        optInEnabled: parsed.data.optInEnabled,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f67AffiliateMarketplace.create({
        tenantId,
        idempotencyKey: idempKey,
        programKey: parsed.data.programKey,
        nicheTag: parsed.data.nicheTag,
        verifiedGmvCents: parsed.data.verifiedGmvCents,
        minPayoutRating: parsed.data.minPayoutRating,
        optInEnabled: parsed.data.optInEnabled,
        status: parsed.data.status,
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F67",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "affiliate_marketplace.created",
        amountCents: created.verifiedGmvCents,
        payload: {
          programKey: created.programKey,
          nicheTag: created.nicheTag,
          tier: eligibility.tier,
          optInEnabled: created.optInEnabled,
        },
      });

      const responseBody = {
        feature: "R29-F67",
        item: created,
        eligibility,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F67",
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

      const parsed = patchMarketplaceSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid affiliate marketplace patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const updateData: Record<string, unknown> = {
        updatedBy: auth.principal.actorId,
      };
      if (parsed.data.nicheTag !== undefined) {
        updateData.nicheTag = parsed.data.nicheTag;
      }
      if (parsed.data.verifiedGmvCents !== undefined) {
        updateData.verifiedGmvCents = parsed.data.verifiedGmvCents;
      }
      if (parsed.data.minPayoutRating !== undefined) {
        updateData.minPayoutRating = parsed.data.minPayoutRating;
      }
      if (parsed.data.optInEnabled !== undefined) {
        updateData.optInEnabled = parsed.data.optInEnabled;
      }
      if (parsed.data.status !== undefined) {
        updateData.status = parsed.data.status;
      }

      let updated;
      try {
        updated = await runtime.repos.f67AffiliateMarketplace.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: updateData,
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
            {
              error: {
                code: "NOT_FOUND",
                message: "Affiliate marketplace program not found.",
              },
            },
            404,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: "R29-F67",
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: "affiliate_marketplace.updated",
        amountCents: updated.verifiedGmvCents,
        payload: {
          expectedVersion: parsed.data.expectedVersion,
          newVersion: updated.version,
          status: updated.status,
          optInEnabled: updated.optInEnabled,
        },
      });

      return jsonResponse({ feature: "R29-F67", item: updated }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const queryId = new URL(req.url).searchParams.get("id")?.trim() || "";
      let bodyData: z.infer<typeof deleteMarketplaceSchema> = {};

      const contentType = req.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        try {
          const rawBody: unknown = await req.json();
          const parsed = deleteMarketplaceSchema.safeParse(rawBody);
          if (!parsed.success) {
            return jsonResponse(
              {
                error: {
                  code: "VALIDATION_ERROR",
                  message: "Invalid delete payload.",
                  issues: parsed.error.issues,
                },
              },
              400,
            );
          }
          bodyData = parsed.data;
        } catch {
          return jsonResponse(
            { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
            400,
          );
        }
      }

      const id = queryId || bodyData.id?.trim() || "";
      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Missing query param id." } },
          400,
        );
      }

      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(
          req,
          bodyData.workspaceId ?? bodyData.tenantId,
        ),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f67AffiliateMarketplace.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Affiliate marketplace program not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: "R29-F67",
        entityId: id,
        actorId: auth.principal.actorId,
        action: "affiliate_marketplace.deleted",
        amountCents: 0,
        payload: { id },
      });

      return jsonResponse({ feature: "R29-F67", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF67Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
