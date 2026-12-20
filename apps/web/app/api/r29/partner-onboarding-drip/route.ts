import { z } from "zod";
import {
  authorizeBatch13Request,
  extractBatch13TenantId,
  getR29Batch13Runtime,
  type R29Batch13Runtime,
} from "@/lib/r29/batch13/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";
import {
  buildOnboardingDripSchedule,
  generateGdprOptOutToken,
} from "@/lib/r29/partner-onboarding-drip/service";

const createOnboardingSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  sequenceKey: z.string().min(2).max(120),
  channel: z.enum(["email", "in_app", "webhook"]).default("email"),
  stepCount: z.number().int().min(1).max(20).default(4),
  dkimVerified: z.boolean().default(true),
  status: z.enum(["active", "paused", "draft", "archived"]).default("active"),
});

const patchOnboardingSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "draft", "archived"]).optional(),
  channel: z.enum(["email", "in_app", "webhook"]).optional(),
  stepCount: z.number().int().min(1).max(20).optional(),
});

const deleteOnboardingSchema = z.object({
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

export function createF61Handlers(
  runtimeProvider: () => R29Batch13Runtime = () => getR29Batch13Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (id) {
        const item = await runtime.repos.f61Onboarding.findById(
          auth.principal.tenantId,
          id,
        );
        if (!item) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Onboarding drip sequence not found.",
              },
            },
            404,
          );
        }
        return jsonResponse({
          feature: "R29-F61",
          tenantId: auth.principal.tenantId,
          item,
        });
      }

      const items = await runtime.repos.f61Onboarding.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F61",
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

      const parsed = createOnboardingSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid partner onboarding drip payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const dripSchedule = buildOnboardingDripSchedule({
        sequenceKey: parsed.data.sequenceKey,
        stepCount: parsed.data.stepCount,
        dkimVerified: parsed.data.dkimVerified,
      });

      if (parsed.data.dkimVerified === false) {
        return jsonResponse(
          {
            error: {
              code: "DKIM_NOT_VERIFIED",
              message:
                "DKIM verification is required before creating an onboarding drip sequence.",
            },
            feature: "R29-F61",
            dripSchedule,
          },
          422,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F61",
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

      const gdprOptOutToken = generateGdprOptOutToken({
        tenantId,
        sequenceKey: parsed.data.sequenceKey,
        signingSecret: runtime.signingSecret,
      });

      const payloadJson = {
        dripSchedule,
        dkimVerified: parsed.data.dkimVerified,
        channel: parsed.data.channel,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f61Onboarding.create({
        tenantId,
        idempotencyKey: idempKey,
        sequenceKey: parsed.data.sequenceKey,
        channel: parsed.data.channel,
        stepCount: dripSchedule.stepCount,
        gdprOptOutToken,
        status: parsed.data.status,
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F61",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "partner_onboarding_drip.created",
        amountCents: 0,
        payload: {
          sequenceKey: created.sequenceKey,
          channel: created.channel,
          stepCount: created.stepCount,
          readyToSend: dripSchedule.readyToSend,
        },
      });

      const responseBody = {
        feature: "R29-F61",
        item: created,
        dripSchedule,
        gdprOptOutToken,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F61",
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

      const parsed = patchOnboardingSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid partner onboarding drip patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(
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
      if (parsed.data.status !== undefined) {
        updateData.status = parsed.data.status;
      }
      if (parsed.data.channel !== undefined) {
        updateData.channel = parsed.data.channel;
      }
      if (parsed.data.stepCount !== undefined) {
        updateData.stepCount = parsed.data.stepCount;
      }

      let updated;
      try {
        updated = await runtime.repos.f61Onboarding.updateOptimistic({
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
                message: "Onboarding drip sequence not found.",
              },
            },
            404,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: "R29-F61",
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: "partner_onboarding_drip.updated",
        amountCents: 0,
        payload: {
          expectedVersion: parsed.data.expectedVersion,
          newVersion: updated.version,
          status: updated.status,
        },
      });

      return jsonResponse({ feature: "R29-F61", item: updated }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const queryId = new URL(req.url).searchParams.get("id")?.trim() || "";
      let bodyData: z.infer<typeof deleteOnboardingSchema> = {};

      const contentType = req.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        try {
          const rawBody: unknown = await req.json();
          const parsed = deleteOnboardingSchema.safeParse(rawBody);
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

      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(
          req,
          bodyData.workspaceId ?? bodyData.tenantId,
        ),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f61Onboarding.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Onboarding drip sequence not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: "R29-F61",
        entityId: id,
        actorId: auth.principal.actorId,
        action: "partner_onboarding_drip.deleted",
        amountCents: 0,
        payload: { id },
      });

      return jsonResponse({ feature: "R29-F61", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF61Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
