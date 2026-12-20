import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import { z } from "zod";
import {
  authorizeBatch9Request,
  extractBatch9TenantId,
  getR29Batch9Runtime,
  type R29Batch9Runtime,
} from "@/lib/r29/batch9/composition-root";
import {
  buildR20PayoutDispatchPlan,
  encryptTaxTinRecord,
  isValidPayoutTransition,
  type PayoutRail,
  type PayoutStatus,
  type TaxFormType,
} from "@/lib/r29/automated-payouts/service";
import {
  createCloudEvent10,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

const createPayoutSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  payoutKey: z.string().min(2).max(120),
  partnerId: z.string().min(2).max(120),
  taxFormType: z.enum(["W-9", "W-8BEN", "W-8BEN-E"]).default("W-9"),
  taxTinPlaintext: z.string().min(4).max(64),
  payoutRail: z
    .enum(["stripe_connect", "wise", "ach", "sepa"])
    .default("stripe_connect"),
  failedRails: z
    .array(z.enum(["stripe_connect", "wise", "ach", "sepa"]))
    .optional(),
  currency: z.string().min(3).max(8).default("USD"),
  amountCents: z.number().int().positive(),
});

const patchPayoutSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum([
    "scheduled",
    "processing",
    "paid",
    "failed_retry",
    "canceled",
  ]),
  failedRails: z
    .array(z.enum(["stripe_connect", "wise", "ach", "sepa"]))
    .optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF44Handlers(
  runtimeProvider: () => R29Batch9Runtime = () => getR29Batch9Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractBatch9TenantId(req);
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const rows = await runtime.repos.f44PayoutsTax.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F44",
        tenantId: auth.principal.tenantId,
        items: rows,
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

      const parsed = createPayoutSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid automated payout payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(
        req,
        parsed.data.workspaceId,
      );
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempotencyKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F44",
          idempotencyKey,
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

      const encryptedTax = encryptTaxTinRecord({
        taxFormType: parsed.data.taxFormType as TaxFormType,
        plaintextTin: parsed.data.taxTinPlaintext,
        signingSecret: runtime.signingSecret,
      });

      const dispatchPlan = buildR20PayoutDispatchPlan({
        tenantId,
        payoutKey: parsed.data.payoutKey,
        partnerId: parsed.data.partnerId,
        primaryRail: parsed.data.payoutRail as PayoutRail,
        failedRails: parsed.data.failedRails as PayoutRail[] | undefined,
        currency: parsed.data.currency,
        amountCents: parsed.data.amountCents,
        signingSecret: runtime.signingSecret,
      });

      const payloadJson = {
        maskedTin: encryptedTax.maskedTin,
        tinSha256: encryptedTax.tinSha256,
        encryptedTin: encryptedTax.encrypted,
        dispatchPlan,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f44PayoutsTax.create({
        tenantId,
        idempotencyKey,
        payoutKey: parsed.data.payoutKey,
        partnerId: parsed.data.partnerId,
        taxFormType: parsed.data.taxFormType,
        payoutRail: dispatchPlan.selectedRail,
        currency: parsed.data.currency.toUpperCase(),
        amountCents: parsed.data.amountCents,
        status: "scheduled",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F44",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "payout.scheduled",
        amountCents: parsed.data.amountCents,
        payload: {
          payoutKey: created.payoutKey,
          selectedRail: dispatchPlan.selectedRail,
          maskedTin: encryptedTax.maskedTin,
          r20DispatchId: dispatchPlan.r20DispatchId,
        },
      });

      const cloudEvent = createCloudEvent10({
        type: "com.bitlishortener.payout.scheduled.v1",
        source: "urn:bitlishortener:r29-f44",
        subject: created.id,
        tenantId,
        data: {
          payoutKey: created.payoutKey,
          selectedRail: dispatchPlan.selectedRail,
          amountCents: created.amountCents,
        },
        signingSecret: runtime.signingSecret,
      });

      const responseBody = {
        feature: "R29-F44",
        item: created,
        maskedTin: encryptedTax.maskedTin,
        dispatchPlan,
        cloudEvent,
      };

      if (idempotencyKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F44",
          idempKey: idempotencyKey,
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

      const parsed = patchPayoutSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid payout patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(
        req,
        parsed.data.workspaceId,
      );
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const existing = await runtime.repos.f44PayoutsTax.findById(
        tenantId,
        parsed.data.id,
      );
      if (!existing) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "Payout record not found." } },
          404,
        );
      }

      if (
        !isValidPayoutTransition(
          existing.status as PayoutStatus,
          parsed.data.status as PayoutStatus,
        )
      ) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_STATE_TRANSITION",
              message: `Cannot transition payout from ${existing.status} to ${parsed.data.status}.`,
            },
          },
          422,
        );
      }

      let updated;
      try {
        updated = await runtime.repos.f44PayoutsTax.updateOptimistic({
          tenantId,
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

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F44",
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: `payout.${parsed.data.status}`,
        amountCents: updated.amountCents,
        payload: {
          fromStatus: existing.status,
          toStatus: parsed.data.status,
        },
      });

      return jsonResponse({ feature: "R29-F44", item: updated }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Missing query param id." } },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(req);
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f44PayoutsTax.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "Payout record not found." } },
          404,
        );
      }

      return jsonResponse({ feature: "R29-F44", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF44Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
