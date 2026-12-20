import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch11Request,
  extractBatch11TenantId,
  getR29Batch11Runtime,
  type R29Batch11Runtime,
} from "@/lib/r29/batch11/composition-root";
import {
  normalizeProcessorRevenueEvent,
  verifyProcessorWebhookSignature,
  type PaymentProcessor,
} from "@/lib/r29/revenue-webhooks/service";
import {
  createCloudEvent10,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

const createWebhookSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  eventKey: z.string().min(2).max(120),
  processor: z.enum(["stripe", "paddle", "razorpay"]),
  eventType: z
    .enum(["charge.succeeded", "refund.created", "dispute.lost"])
    .default("charge.succeeded"),
  currency: z.string().min(3).max(8).default("USD"),
  grossAmountCents: z.number().int().positive(),
  refundedAmountCents: z.number().int().nonnegative().optional(),
  commissionBps: z.number().int().min(0).max(5000).default(2000),
  webhookSignature: z.string().min(16).optional(),
});

const patchWebhookSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["processed", "reconciled", "clawed_back"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF52Handlers(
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

      const items = await runtime.repos.f52RevenueWebhooks.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F52",
        tenantId: auth.principal.tenantId,
        items,
      });
    },

    async POST(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      let rawText: string;
      let rawBody: unknown;
      try {
        rawText = await req.text();
        rawBody = JSON.parse(rawText);
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = createWebhookSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid revenue webhook payload.",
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

      const headerSig =
        req.headers.get("x-webhook-signature")?.trim() ||
        parsed.data.webhookSignature;
      if (headerSig) {
        const verified = verifyProcessorWebhookSignature({
          rawPayload: rawText,
          providedSignature: headerSig,
          signingSecret: runtime.signingSecret,
        });
        if (!verified) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_WEBHOOK_SIGNATURE",
                message: "Processor webhook HMAC-SHA256 signature failed.",
              },
            },
            401,
          );
        }
      }

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F52",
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

      const normalized = normalizeProcessorRevenueEvent({
        tenantId,
        processor: parsed.data.processor as PaymentProcessor,
        eventKey: parsed.data.eventKey,
        eventType: parsed.data.eventType,
        currency: parsed.data.currency,
        grossAmountCents: parsed.data.grossAmountCents,
        refundedAmountCents: parsed.data.refundedAmountCents,
        commissionBps: parsed.data.commissionBps,
      });

      const payloadJson = { normalized };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f52RevenueWebhooks.create({
        tenantId,
        idempotencyKey: idempKey,
        eventKey: normalized.eventKey,
        processor: normalized.processor,
        eventType: normalized.eventType,
        currency: normalized.currency,
        netAmountCents: normalized.netAmountCents,
        clawbackCents: normalized.clawbackCents,
        status: normalized.clawbackCents > 0 ? "clawed_back" : "processed",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F52",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: `revenue.${normalized.processor}.${normalized.eventType}`,
        amountCents: normalized.netAmountCents,
        payload: {
          clawbackCents: normalized.clawbackCents,
          reconciliationDigest: normalized.reconciliationDigest,
        },
      });

      const cloudEvent = createCloudEvent10({
        type: "com.bitlishortener.revenue.webhook.normalized.v1",
        source: `urn:bitlishortener:r29-f52:${normalized.processor}`,
        subject: created.id,
        tenantId,
        data: {
          processor: normalized.processor,
          netAmountCents: normalized.netAmountCents,
          clawbackCents: normalized.clawbackCents,
        },
        signingSecret: runtime.signingSecret,
      });

      const responseBody = {
        feature: "R29-F52",
        item: created,
        normalized,
        cloudEvent,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F52",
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

      const parsed = patchWebhookSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid revenue webhook patch payload.",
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
        updated = await runtime.repos.f52RevenueWebhooks.updateOptimistic({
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

      return jsonResponse({ feature: "R29-F52", item: updated }, 200);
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

      const deleted = await runtime.repos.f52RevenueWebhooks.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Revenue webhook record not found.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F52", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF52Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
