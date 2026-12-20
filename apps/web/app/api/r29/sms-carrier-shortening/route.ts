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
  evaluateCarrierSafeShortLink,
  generateCompactCarrierCode,
} from "@/lib/r29/sms-carrier-shortening/service";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const createSmsDomainSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  domainKey: z.string().min(2).max(120),
  carrierDomain: z.string().min(4).max(255),
  shortCode: z.string().min(4).max(16).optional(),
  messageBody: z.string().max(480).optional(),
  dltTemplateId: z.string().min(4).max(64).optional(),
  tenDlcCampaignId: z.string().min(4).max(64).optional(),
  status: z.enum(["active", "paused", "archived"]).default("active"),
});

const patchSmsDomainSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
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

export function createF71Handlers(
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
        await runtime.repos.f71SmsCarrierShortening.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F71", items });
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

      const parsed = createSmsDomainSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid SMS carrier shortening payload.",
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

      const shortCode =
        parsed.data.shortCode ??
        generateCompactCarrierCode(`${tenantId}:${parsed.data.domainKey}`);
      const evaluation = evaluateCarrierSafeShortLink({
        carrierDomain: parsed.data.carrierDomain,
        shortCode,
        messageBody: parsed.data.messageBody,
        dltTemplateId: parsed.data.dltTemplateId,
        tenDlcCampaignId: parsed.data.tenDlcCampaignId,
      });

      if (!evaluation.compliant) {
        return jsonResponse(
          {
            error: {
              code: "CARRIER_COMPLIANCE_FAILED",
              message: evaluation.reasons.join(" "),
              reasons: evaluation.reasons,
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
          "R29-F71",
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

      const auditChecksum = computeSha256Hex(
        `R29-F71:${tenantId}:${parsed.data.domainKey}:${evaluation.compactUrl}`,
      );

      const created = await runtime.repos.f71SmsCarrierShortening.create({
        tenantId,
        idempotencyKey: idempKey,
        domainKey: parsed.data.domainKey,
        carrierDomain: evaluation.carrierDomain,
        dltTemplateId: parsed.data.dltTemplateId ?? null,
        tenDlcCampaignId: parsed.data.tenDlcCampaignId ?? null,
        deliveryRatePct: evaluation.estimatedDeliveryRatePct,
        status: parsed.data.status,
        payloadJson: { evaluation },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F71",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          domainKey: created.domainKey,
          carrierDomain: created.carrierDomain,
        },
      });

      const responseBody = {
        feature: "R29-F71",
        item: created,
        evaluation,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F71",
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

      const parsed = patchSmsDomainSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid SMS carrier update payload.",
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
        updated = await runtime.repos.f71SmsCarrierShortening.updateOptimistic({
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
                message: "Carrier domain not found.",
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
                message: "Carrier domain version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F71",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: { status: updated.status, version: updated.version },
      });

      return jsonResponse({ feature: "R29-F71", item: updated });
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

      const deleted = await runtime.repos.f71SmsCarrierShortening.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: { code: "NOT_FOUND", message: "Carrier domain not found." },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F71",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F71", deleted: true, id });
    },
  };
}

const defaultHandlers = createF71Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
