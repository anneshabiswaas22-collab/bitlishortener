import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch15Request,
  extractBatch15TenantId,
  getR29Batch15Runtime,
  type R29Batch15Runtime,
} from "@/lib/r29/batch15/composition-root";
import {
  classifyDarkSocialSignal,
  hashDarkSocialFingerprint,
} from "@/lib/r29/dark-social-attribution/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const createSignalSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  signalKey: z.string().min(2).max(120),
  selfReportedSource: z.string().max(500).optional(),
  copyHookMatched: z.boolean().default(false),
  referrerUrl: z.string().url().max(2048).optional(),
  dealValueCents: z.number().int().min(0).max(1_000_000_000),
  sessionSeed: z.string().min(1).max(256).optional(),
  status: z
    .enum(["attributed", "reviewed", "disputed", "archived"])
    .default("attributed"),
});

const patchSignalSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["attributed", "reviewed", "disputed", "archived"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF75Handlers(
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
        await runtime.repos.f75DarkSocialAttribution.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F75", items });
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

      const parsed = createSignalSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid dark-social attribution payload.",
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
          "R29-F75",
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

      const attribution = classifyDarkSocialSignal({
        selfReportedSource: parsed.data.selfReportedSource,
        copyHookMatched: parsed.data.copyHookMatched,
        referrerUrl: parsed.data.referrerUrl,
        dealValueCents: parsed.data.dealValueCents,
      });

      const fingerprintHash = parsed.data.sessionSeed
        ? hashDarkSocialFingerprint({
            tenantId,
            sessionSeed: parsed.data.sessionSeed,
            signingSecret: runtime.signingSecret,
          })
        : null;

      const auditChecksum = computeSha256Hex(
        `R29-F75:${tenantId}:${parsed.data.signalKey}:${attribution.channelSource}:${attribution.attributedCents}:${attribution.confidenceScore}`,
      );

      const created = await runtime.repos.f75DarkSocialAttribution.create({
        tenantId,
        idempotencyKey: idempKey,
        signalKey: parsed.data.signalKey,
        channelSource: attribution.channelSource,
        attributedCents: attribution.attributedCents,
        confidenceScore: attribution.confidenceScore,
        status: parsed.data.status,
        payloadJson: {
          attributionMethod: attribution.attributionMethod,
          matchedSignals: attribution.matchedSignals,
          copyHookMatched: attribution.copyHookMatched,
          dealValueCents: parsed.data.dealValueCents,
          fingerprintHash,
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F75",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          signalKey: created.signalKey,
          channelSource: created.channelSource,
          attributedCents: created.attributedCents,
          confidenceScore: created.confidenceScore,
        },
      });

      const responseBody = {
        feature: "R29-F75",
        item: created,
        attribution,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F75",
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

      const parsed = patchSignalSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid dark-social attribution update payload.",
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
        updated = await runtime.repos.f75DarkSocialAttribution.updateOptimistic(
          {
            tenantId,
            id: parsed.data.id,
            expectedVersion: parsed.data.expectedVersion,
            data: {
              status: parsed.data.status,
              updatedBy: auth.principal.actorId,
            },
          },
        );
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Attribution signal not found.",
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
                message: "Attribution signal version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F75",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: { status: updated.status, version: updated.version },
      });

      return jsonResponse({ feature: "R29-F75", item: updated });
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

      const deleted = await runtime.repos.f75DarkSocialAttribution.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Attribution signal not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F75",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F75", deleted: true, id });
    },
  };
}

const defaultHandlers = createF75Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
