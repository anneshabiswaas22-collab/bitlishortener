import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch6Request,
  extractBatch6TenantId,
  getR29Batch6Runtime,
  type R29Batch6Runtime,
} from "@/lib/r29/batch6/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F26_FEATURE_CODE = "R29-F26";
export const F26_ROUTE_KEY =
  "/api/v2/bitlishortener/r25-branded-email-edge-inbound-reply-pipe";
export const F26_EVENT_TYPE =
  "com.meridian.r29.r25_branded_email_edge_inbound_reply_pipe.v1";

export type F26DeliveryState =
  | "queued"
  | "dispatching"
  | "delivered"
  | "bounced"
  | "failed";

const ALLOWED_DELIVERY_TRANSITIONS: Record<
  F26DeliveryState,
  readonly F26DeliveryState[]
> = {
  queued: ["dispatching"],
  dispatching: ["delivered", "bounced", "failed"],
  delivered: [],
  bounced: [],
  failed: [],
};

export function isValidDeliveryTransition(
  current: string,
  next: F26DeliveryState,
): boolean {
  const allowed = ALLOWED_DELIVERY_TRANSITIONS[current as F26DeliveryState];
  if (!allowed) {
    return false;
  }
  return allowed.includes(next);
}

export const f26DeliveryStateSchema = z.enum([
  "queued",
  "dispatching",
  "delivered",
  "bounced",
  "failed",
]);

export const f26DirectionSchema = z.enum(["outbound", "inbound"]);

export const f26CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  messageKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/),
  senderDomain: z
    .string()
    .min(3)
    .max(253)
    .regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/),
  dkimSelector: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[a-zA-Z0-9-]+$/),
  direction: f26DirectionSchema.default("outbound"),
  subject: z.string().min(1).max(998),
  body: z.string().max(131072).default(""),
  inboundSignature: z.string().min(1).max(1024).optional(),
  expectedInboundSignature: z.string().min(1).max(1024).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f26UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  deliveryState: f26DeliveryStateSchema.optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  inboundSignature: z.string().min(1).max(1024).optional(),
  expectedInboundSignature: z.string().min(1).max(1024).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f26DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

export interface DkimSignatureResult {
  signature: string;
  bodyHash: string;
  header: string;
}

export function computeDkimSignature(params: {
  senderDomain: string;
  selector: string;
  subject: string;
  bodyHash: string;
  signingSecret: string;
}): DkimSignatureResult {
  const canonical = `d=${params.senderDomain};s=${params.selector};subject=${params.subject};bh=${params.bodyHash}`;
  const signature = createHmac("sha256", params.signingSecret)
    .update(canonical, "utf8")
    .digest("base64");
  const header = `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${params.senderDomain}; s=${params.selector}; h=subject; bh=${params.bodyHash}; b=${signature}`;
  return {
    signature,
    bodyHash: params.bodyHash,
    header,
  };
}

export function verifyInboundReplySignature(
  signature: string,
  expected: string,
  signingSecret: string,
): boolean {
  if (!signature || !expected || !signingSecret) {
    return false;
  }
  const actualDigest = createHmac("sha256", signingSecret)
    .update(signature, "utf8")
    .digest();
  const expectedDigest = createHmac("sha256", signingSecret)
    .update(expected, "utf8")
    .digest();
  if (actualDigest.length !== expectedDigest.length) {
    return false;
  }
  return timingSafeEqual(actualDigest, expectedDigest);
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF26Handlers(
  runtimeOverrides?: Partial<R29Batch6Runtime>,
) {
  const getRuntime = () => getR29Batch6Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const limitParam = url.searchParams.get("limit");
      const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 50;
      const limit =
        Number.isFinite(parsedLimit) && parsedLimit > 0 && parsedLimit <= 200
          ? parsedLimit
          : 50;

      const requestedTenantId = extractBatch6TenantId(req);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        if (id) {
          const item = await runtime.repos.f26Comms.findById(
            auth.principal.tenantId,
            id,
          );
          if (!item) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Email delivery record not found for tenant.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse(
            {
              feature: F26_FEATURE_CODE,
              tenantId: auth.principal.tenantId,
              item,
            },
            200,
          );
        }

        const rows = await runtime.repos.f26Comms.listByTenant(
          auth.principal.tenantId,
          limit,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F26_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows,
            count: rows.length,
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to query email delivery records.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f26CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F26 email delivery payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey =
        req.headers.get("idempotency-key")?.trim() || undefined;

      if (
        input.direction === "inbound" &&
        input.inboundSignature &&
        input.expectedInboundSignature
      ) {
        const verified = verifyInboundReplySignature(
          input.inboundSignature,
          input.expectedInboundSignature,
          runtime.signingSecret,
        );
        if (!verified) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_SIGNATURE",
                message: "Inbound reply signature verification failed.",
              },
            },
            401,
          );
        }
      }

      try {
        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F26_ROUTE_KEY,
            idempotencyKey,
          );
          if (existing) {
            return jsonResponse(
              {
                ...(existing.responseJson as Record<string, unknown>),
                idempotentReplay: true,
              },
              existing.responseCode,
            );
          }
        }

        const bodyHash = createHash("sha256")
          .update(input.body, "utf8")
          .digest("base64");
        const dkim = computeDkimSignature({
          senderDomain: input.senderDomain,
          selector: input.dkimSelector,
          subject: input.subject,
          bodyHash,
          signingSecret: runtime.signingSecret,
        });

        const auditChecksum = sha256Canonical({
          messageKey: input.messageKey,
          senderDomain: input.senderDomain,
          dkimSelector: input.dkimSelector,
          direction: input.direction,
          deliveryState: "queued",
          bodyHash,
          dkimSignature: dkim.signature,
        });

        const payloadJson = {
          subject: input.subject,
          bodyHash,
          dkimSignature: dkim.signature,
          dkimHeader: dkim.header,
          inboundSignatureVerified:
            input.direction === "inbound" &&
            Boolean(input.inboundSignature && input.expectedInboundSignature),
          metadata: input.metadata ?? {},
        };

        const created = await runtime.repos.f26Comms.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          messageKey: input.messageKey,
          senderDomain: input.senderDomain,
          dkimSelector: input.dkimSelector,
          direction: input.direction,
          deliveryState: "queued",
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F26_EVENT_TYPE,
          source: F26_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            messageKey: created.messageKey,
            senderDomain: created.senderDomain,
            dkimSelector: created.dkimSelector,
            direction: created.direction,
            deliveryState: created.deliveryState,
            dkimHeader: dkim.header,
            auditChecksum,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F26_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "comms.email.create",
          payload: {
            messageKey: created.messageKey,
            senderDomain: created.senderDomain,
            direction: created.direction,
            deliveryState: created.deliveryState,
            auditChecksum,
          },
        });

        const responseBody = {
          feature: F26_FEATURE_CODE,
          tenantId,
          item: created,
          dkim,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F26_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: auditChecksum,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responseBody, 201);
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to create email delivery record.",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f26UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F26 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;

      if (input.inboundSignature && input.expectedInboundSignature) {
        const verified = verifyInboundReplySignature(
          input.inboundSignature,
          input.expectedInboundSignature,
          runtime.signingSecret,
        );
        if (!verified) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_SIGNATURE",
                message: "Inbound reply signature verification failed.",
              },
            },
            401,
          );
        }
      }

      try {
        const current = await runtime.repos.f26Comms.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Email delivery record not found for tenant.",
              },
            },
            404,
          );
        }

        const nextDeliveryState =
          input.deliveryState ?? (current.deliveryState as F26DeliveryState);
        if (
          input.deliveryState !== undefined &&
          input.deliveryState !== current.deliveryState &&
          !isValidDeliveryTransition(current.deliveryState, input.deliveryState)
        ) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Invalid delivery state transition: ${current.deliveryState} -> ${input.deliveryState}.`,
              },
            },
            409,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};

        const nextPayload = {
          ...currentPayload,
          metadata: input.metadata ?? currentPayload.metadata ?? {},
          ...(input.inboundSignature && input.expectedInboundSignature
            ? { inboundSignatureVerified: true }
            : {}),
        };

        const nextStatus = input.status ?? current.status;
        const auditChecksum = sha256Canonical({
          messageKey: current.messageKey,
          senderDomain: current.senderDomain,
          dkimSelector: current.dkimSelector,
          direction: current.direction,
          deliveryState: nextDeliveryState,
          status: nextStatus,
          payload: nextPayload,
        });

        const updated = await runtime.repos.f26Comms.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            deliveryState: nextDeliveryState,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        if (!updated) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "Optimistic lock conflict: expectedVersion mismatch.",
              },
            },
            409,
          );
        }

        const event = buildCloudEventEnvelope({
          type: F26_EVENT_TYPE,
          source: F26_ROUTE_KEY,
          tenantId,
          subject: updated.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: updated.id,
            messageKey: updated.messageKey,
            previousDeliveryState: current.deliveryState,
            deliveryState: updated.deliveryState,
            status: updated.status,
            version: updated.version,
            auditChecksum,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F26_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "comms.email.update",
          payload: {
            previousDeliveryState: current.deliveryState,
            deliveryState: updated.deliveryState,
            status: updated.status,
            version: updated.version,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F26_FEATURE_CODE,
            tenantId,
            item: updated,
            event,
          },
          200,
        );
      } catch (error) {
        if (error instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: error.message,
              },
            },
            409,
          );
        }
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to update email delivery record.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      let id = url.searchParams.get("id")?.trim() || "";
      let bodyTenantId: string | undefined;

      if (!id) {
        try {
          const rawBody = await req.json();
          const parsed = f26DeleteSchema.safeParse(rawBody);
          if (parsed.success) {
            id = parsed.data.id;
            bodyTenantId = parsed.data.workspaceId;
          }
        } catch {
          // Query parameters fallback when no JSON body is provided.
        }
      }

      const requestedTenantId = extractBatch6TenantId(req, bodyTenantId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Parameter 'id' is required.",
            },
          },
          400,
        );
      }

      try {
        const deleted = await runtime.repos.f26Comms.deleteById(
          auth.principal.tenantId,
          id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Email delivery record not found for tenant.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F26_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "comms.email.delete",
          payload: { id },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F26_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            deleted: true,
            id,
          },
          200,
        );
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete email delivery record.",
            },
          },
          500,
        );
      }
    },
  };
}
