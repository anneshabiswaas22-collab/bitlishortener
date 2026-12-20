import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch15Request,
  extractBatch15TenantId,
  getR29Batch15Runtime,
  type R29Batch15Runtime,
} from "@/lib/r29/batch15/composition-root";
import {
  rankLeaderboardEntries,
  scorePartnerLeaderboardEntry,
} from "@/lib/r29/partner-leaderboard/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const leaderboardEntrySchema = z.object({
  partnerId: z.string().min(1).max(128),
  verifiedSalesCount: z.number().int().min(0),
  rawClicksCount: z.number().int().min(0).default(0),
  verifiedRevenueCents: z.number().int().min(0).default(0),
});

const createLeaderboardSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  boardKey: z.string().min(2).max(120),
  period: z.string().min(2).max(40).default("monthly"),
  bountyPoolCents: z.number().int().min(0).max(100_000_000).default(0),
  verifiedSalesOnly: z.boolean().default(true),
  anonymizeAliases: z.boolean().default(true),
  status: z
    .enum(["draft", "active", "paused", "settled", "archived"])
    .default("active"),
  entries: z.array(leaderboardEntrySchema).min(1).max(1000),
});

const patchLeaderboardSchema = z
  .object({
    workspaceId: z.string().min(1).optional(),
    tenantId: z.string().min(1).optional(),
    id: z.string().min(1),
    expectedVersion: z.number().int().min(1),
    status: z
      .enum(["draft", "active", "paused", "settled", "archived"])
      .optional(),
    bountyPoolCents: z.number().int().min(0).max(100_000_000).optional(),
    verifiedSalesOnly: z.boolean().optional(),
    anonymizeAliases: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.bountyPoolCents !== undefined ||
      data.verifiedSalesOnly !== undefined ||
      data.anonymizeAliases !== undefined,
    { message: "At least one updatable field is required." },
  );

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF72Handlers(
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
        await runtime.repos.f72PartnerLeaderboard.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F72", items });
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

      const parsed = createLeaderboardSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid partner leaderboard payload.",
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

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F72",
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

      const scoredEntries = parsed.data.entries.map((entry) =>
        scorePartnerLeaderboardEntry({
          partnerId: entry.partnerId,
          verifiedSalesCount: entry.verifiedSalesCount,
          rawClicksCount: entry.rawClicksCount,
          verifiedRevenueCents: entry.verifiedRevenueCents,
          verifiedSalesOnly: parsed.data.verifiedSalesOnly,
          anonymizeAliases: parsed.data.anonymizeAliases,
          signingSecret: runtime.signingSecret,
        }),
      );
      const leaderboard = rankLeaderboardEntries(scoredEntries);

      const leaderboardDigest = computeSha256Hex(JSON.stringify(leaderboard));
      const auditChecksum = computeSha256Hex(
        `R29-F72:${tenantId}:${parsed.data.boardKey}:${parsed.data.period}:${leaderboardDigest}`,
      );

      const created = await runtime.repos.f72PartnerLeaderboard.create({
        tenantId,
        idempotencyKey: idempKey,
        boardKey: parsed.data.boardKey,
        period: parsed.data.period,
        bountyPoolCents: parsed.data.bountyPoolCents,
        verifiedSalesOnly: parsed.data.verifiedSalesOnly,
        anonymizeAliases: parsed.data.anonymizeAliases,
        status: parsed.data.status,
        payloadJson: {
          leaderboard,
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F72",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          boardKey: created.boardKey,
          period: created.period,
          bountyPoolCents: created.bountyPoolCents,
          verifiedSalesOnly: created.verifiedSalesOnly,
          anonymizeAliases: created.anonymizeAliases,
          entryCount: leaderboard.length,
        },
      });

      const responseBody = {
        feature: "R29-F72",
        item: created,
        leaderboard,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F72",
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

      const parsed = patchLeaderboardSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid partner leaderboard update payload.",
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

      const updateData: {
        status?: string;
        bountyPoolCents?: number;
        verifiedSalesOnly?: boolean;
        anonymizeAliases?: boolean;
        updatedBy: string;
      } = {
        updatedBy: auth.principal.actorId,
      };
      if (parsed.data.status !== undefined) {
        updateData.status = parsed.data.status;
      }
      if (parsed.data.bountyPoolCents !== undefined) {
        updateData.bountyPoolCents = parsed.data.bountyPoolCents;
      }
      if (parsed.data.verifiedSalesOnly !== undefined) {
        updateData.verifiedSalesOnly = parsed.data.verifiedSalesOnly;
      }
      if (parsed.data.anonymizeAliases !== undefined) {
        updateData.anonymizeAliases = parsed.data.anonymizeAliases;
      }

      let updated;
      try {
        updated = await runtime.repos.f72PartnerLeaderboard.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: updateData,
        });
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Partner leaderboard not found.",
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
                message: "Partner leaderboard version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F72",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: {
          status: updated.status,
          bountyPoolCents: updated.bountyPoolCents,
          verifiedSalesOnly: updated.verifiedSalesOnly,
          anonymizeAliases: updated.anonymizeAliases,
          version: updated.version,
        },
      });

      return jsonResponse({ feature: "R29-F72", item: updated });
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

      const deleted = await runtime.repos.f72PartnerLeaderboard.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Partner leaderboard not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F72",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F72", deleted: true, id });
    },
  };
}

const defaultHandlers = createF72Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
