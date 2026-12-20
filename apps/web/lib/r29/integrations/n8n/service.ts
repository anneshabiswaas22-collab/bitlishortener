import { ZodError, z } from "zod";
import {
  authorizeBatch3Request,
  extractBatch3TenantId,
  getR29Batch3Runtime,
  type R29Batch3Runtime,
} from "../../batch3/composition-root";
import type { F13OutboxRow } from "../../batch3/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  createSseStream,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F13_FEATURE_CODE = "R29-F13";
export const F13_ROUTE_KEY =
  "/api/v2/bitlishortener/r03-cloudevents-durable-workflow-bridge";
export const F13_EVENT_TYPE =
  "com.meridian.r29.r03_cloudevents_durable_workflow_bridge.v1";

export type OutboxDeliveryState =
  | "pending"
  | "dispatched"
  | "delivered"
  | "dead_letter";

export const f13CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  eventType: z.string().min(3).max(160),
  targetWorkflow: z.string().min(1).max(160),
  eventPayload: z.record(z.string(), z.unknown()),
  status: z.enum(["active", "paused"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f13UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  deliveryState: z
    .enum(["pending", "dispatched", "delivered", "dead_letter"])
    .optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface OutboxTransitionInput {
  currentState: OutboxDeliveryState;
  nextState: OutboxDeliveryState;
  retryCount: number;
  maxRetries?: number;
}

export interface OutboxTransitionResult {
  allowed: boolean;
  deliveryState: OutboxDeliveryState;
  retryCount: number;
  maxRetries: number;
  deadLettered: boolean;
  reason: string;
}

const DEFAULT_MAX_RETRIES = 5;

export function computeOutboxTransition(
  params: OutboxTransitionInput,
): OutboxTransitionResult {
  const maxRetries = Math.max(
    1,
    Math.floor(params.maxRetries ?? DEFAULT_MAX_RETRIES),
  );
  const currentRetryCount = Math.max(0, Math.floor(params.retryCount));
  const { currentState, nextState } = params;

  if (currentState === "delivered") {
    if (nextState === "delivered") {
      return {
        allowed: true,
        deliveryState: "delivered",
        retryCount: currentRetryCount,
        maxRetries,
        deadLettered: false,
        reason: "NO_OP_SAME_STATE",
      };
    }
    return {
      allowed: false,
      deliveryState: currentState,
      retryCount: currentRetryCount,
      maxRetries,
      deadLettered: false,
      reason: "TERMINAL_STATE_DELIVERED",
    };
  }

  if (currentState === "dead_letter") {
    if (nextState === "dead_letter") {
      return {
        allowed: true,
        deliveryState: "dead_letter",
        retryCount: currentRetryCount,
        maxRetries,
        deadLettered: true,
        reason: "NO_OP_SAME_STATE",
      };
    }
    return {
      allowed: false,
      deliveryState: currentState,
      retryCount: currentRetryCount,
      maxRetries,
      deadLettered: true,
      reason: "TERMINAL_STATE_DEAD_LETTER",
    };
  }

  if (currentState === "pending") {
    if (nextState === "pending") {
      return {
        allowed: true,
        deliveryState: "pending",
        retryCount: currentRetryCount,
        maxRetries,
        deadLettered: false,
        reason: "NO_OP_SAME_STATE",
      };
    }
    if (nextState === "dispatched") {
      if (currentRetryCount >= maxRetries) {
        return {
          allowed: true,
          deliveryState: "dead_letter",
          retryCount: currentRetryCount,
          maxRetries,
          deadLettered: true,
          reason: "MAX_RETRIES_EXCEEDED_DEAD_LETTER",
        };
      }
      return {
        allowed: true,
        deliveryState: "dispatched",
        retryCount: currentRetryCount,
        maxRetries,
        deadLettered: false,
        reason: "DISPATCHED",
      };
    }
    if (nextState === "dead_letter") {
      return {
        allowed: true,
        deliveryState: "dead_letter",
        retryCount: currentRetryCount,
        maxRetries,
        deadLettered: true,
        reason: "EXPLICIT_DEAD_LETTER",
      };
    }
    return {
      allowed: false,
      deliveryState: currentState,
      retryCount: currentRetryCount,
      maxRetries,
      deadLettered: false,
      reason: "INVALID_TRANSITION_PENDING_TO_DELIVERED",
    };
  }

  // currentState === "dispatched"
  if (nextState === "delivered") {
    return {
      allowed: true,
      deliveryState: "delivered",
      retryCount: currentRetryCount,
      maxRetries,
      deadLettered: false,
      reason: "DELIVERED",
    };
  }

  if (nextState === "dead_letter") {
    return {
      allowed: true,
      deliveryState: "dead_letter",
      retryCount: currentRetryCount,
      maxRetries,
      deadLettered: true,
      reason: "EXPLICIT_DEAD_LETTER",
    };
  }

  // Retries: dispatched -> pending (re-queued) or dispatched -> dispatched (redelivery)
  const incrementedRetryCount = currentRetryCount + 1;
  if (incrementedRetryCount >= maxRetries) {
    return {
      allowed: true,
      deliveryState: "dead_letter",
      retryCount: incrementedRetryCount,
      maxRetries,
      deadLettered: true,
      reason: "MAX_RETRIES_EXCEEDED_DEAD_LETTER",
    };
  }

  return {
    allowed: true,
    deliveryState: nextState,
    retryCount: incrementedRetryCount,
    maxRetries,
    deadLettered: false,
    reason: "RETRY_SCHEDULED",
  };
}

export function buildSignedOutboxCloudEvent<T>(params: {
  eventType: string;
  subject: string;
  tenantId: string;
  data: T;
  signingSecret: string;
  source?: string;
  now?: Date;
}): CloudEventEnvelope<T> {
  return buildCloudEventEnvelope({
    type: params.eventType,
    source: params.source ?? F13_ROUTE_KEY,
    subject: params.subject,
    tenantId: params.tenantId,
    data: params.data,
    signingSecret: params.signingSecret,
    now: params.now,
  });
}

function normalizeDeliveryState(value: string): OutboxDeliveryState {
  if (
    value === "pending" ||
    value === "dispatched" ||
    value === "delivered" ||
    value === "dead_letter"
  ) {
    return value;
  }
  return "pending";
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function serializeF13(row: F13OutboxRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    eventType: row.eventType,
    targetWorkflow: row.targetWorkflow,
    deliveryState: row.deliveryState,
    retryCount: row.retryCount,
    status: row.status,
    payloadJson: row.payloadJson,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function handleDomainError(
  err: unknown,
  tenantId: string,
  runtime: R29Batch3Runtime,
  fallbackCode: string,
  fallbackMessage: string,
): Response {
  if (err instanceof ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Validation failed.",
          issues: err.issues,
        },
      },
      400,
    );
  }
  if (err instanceof OptimisticLockConflictError) {
    return jsonResponse(
      { error: { code: "VERSION_CONFLICT", message: err.message } },
      409,
    );
  }
  if (err instanceof EntityNotFoundError) {
    return jsonResponse(
      { error: { code: "NOT_FOUND", message: err.message } },
      404,
    );
  }
  runtime.circuitBreaker.recordFailure(tenantId);
  return jsonResponse(
    {
      error: {
        code: fallbackCode,
        message: err instanceof Error ? err.message : fallbackMessage,
      },
    },
    500,
  );
}

export function createF13Handlers(
  getRuntime: () => R29Batch3Runtime = getR29Batch3Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      try {
        const items = await runtime.repos.f13Outbox.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const url = new URL(req.url);
        if (url.searchParams.get("stream") === "sse") {
          const sseEvents: Array<{
            event: string;
            id?: string;
            data: unknown;
          }> = items.map((row) => ({
            id: row.id,
            event: "outbox.row",
            data: serializeF13(row),
          }));
          sseEvents.push({
            event: "outbox.snapshot",
            data: {
              feature: F13_FEATURE_CODE,
              tenantId: auth.principal.tenantId,
              count: items.length,
              circuitState: runtime.circuitBreaker.getState(
                auth.principal.tenantId,
              ),
            },
          });

          const stream = createSseStream(sseEvents);
          return new Response(stream, {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-store",
              Connection: "keep-alive",
            },
          });
        }

        return jsonResponse({
          feature: F13_FEATURE_CODE,
          items: items.map(serializeF13),
          latencyMs: Math.max(0, Date.now() - startedAt),
          circuitState: runtime.circuitBreaker.getState(
            auth.principal.tenantId,
          ),
        });
      } catch (err) {
        return handleDomainError(
          err,
          auth.principal.tenantId,
          runtime,
          "INTERNAL_ERROR",
          "Unexpected error",
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const startedAt = Date.now();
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

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractBatch3TenantId(req, bodyTenant);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f13CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F13 CloudEvents outbox payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);
      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          auth.principal.tenantId,
          F13_ROUTE_KEY,
          idempKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency-Key reused with different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(existing.responseJson, existing.responseCode, {
            "X-Idempotent-Replay": "true",
          });
        }
      }

      try {
        const deliveryState: OutboxDeliveryState = "pending";
        const retryCount = 0;

        const cloudEvent = buildSignedOutboxCloudEvent({
          eventType: parsed.data.eventType,
          subject: parsed.data.targetWorkflow,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: parsed.data.eventPayload,
        });

        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          eventType: parsed.data.eventType,
          targetWorkflow: parsed.data.targetWorkflow,
          deliveryState,
          retryCount,
          status: parsed.data.status,
          eventPayload: parsed.data.eventPayload,
          cloudEventSignature: cloudEvent.signature,
        });

        const created = await runtime.repos.f13Outbox.create({
          tenantId: auth.principal.tenantId,
          eventType: parsed.data.eventType,
          targetWorkflow: parsed.data.targetWorkflow,
          deliveryState,
          retryCount,
          status: parsed.data.status,
          payloadJson: {
            eventPayload: parsed.data.eventPayload,
            cloudEvent,
            metadata: parsed.data.metadata ?? {},
          },
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const ledger = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F13_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "ENQUEUE_CLOUDEVENT_OUTBOX",
          payload: {
            eventType: created.eventType,
            targetWorkflow: created.targetWorkflow,
            deliveryState: created.deliveryState,
            retryCount: created.retryCount,
            status: created.status,
            cloudEventId: cloudEvent.id,
            auditChecksum,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F13_EVENT_TYPE,
          source: F13_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            eventType: created.eventType,
            targetWorkflow: created.targetWorkflow,
            deliveryState: created.deliveryState,
            retryCount: created.retryCount,
            status: created.status,
            cloudEventId: cloudEvent.id,
            cloudEventSignature: cloudEvent.signature,
            ledgerHash: ledger.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F13_FEATURE_CODE,
          item: serializeF13(created),
          cloudEvent,
          event,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F13_ROUTE_KEY,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        return jsonResponse(responseBody, 201);
      } catch (err) {
        return handleDomainError(
          err,
          auth.principal.tenantId,
          runtime,
          "PERSISTENCE_ERROR",
          "Create failed",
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

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractBatch3TenantId(req, bodyTenant);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f13UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F13 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f13Outbox.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const currentDeliveryState = normalizeDeliveryState(
          current.deliveryState,
        );
        let nextDeliveryState: OutboxDeliveryState = currentDeliveryState;
        let nextRetryCount = current.retryCount;
        let transition: OutboxTransitionResult | null = null;

        if (parsed.data.deliveryState !== undefined) {
          transition = computeOutboxTransition({
            currentState: currentDeliveryState,
            nextState: parsed.data.deliveryState,
            retryCount: current.retryCount,
          });
          if (!transition.allowed) {
            return jsonResponse(
              {
                error: {
                  code: "INVALID_STATE_TRANSITION",
                  message: `Invalid outbox transition from ${currentDeliveryState} to ${parsed.data.deliveryState} (${transition.reason}).`,
                  transition,
                },
              },
              409,
            );
          }
          nextDeliveryState = transition.deliveryState;
          nextRetryCount = transition.retryCount;
        }

        const nextStatus = parsed.data.status ?? current.status;
        const existingPayload: Record<string, unknown> =
          typeof current.payloadJson === "object" &&
          current.payloadJson !== null &&
          !Array.isArray(current.payloadJson)
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const nextPayloadJson: Record<string, unknown> =
          parsed.data.metadata !== undefined
            ? {
                ...existingPayload,
                metadata: parsed.data.metadata,
              }
            : existingPayload;

        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          id: current.id,
          deliveryState: nextDeliveryState,
          retryCount: nextRetryCount,
          status: nextStatus,
          version: current.version + 1,
        });

        const updated = await runtime.repos.f13Outbox.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            deliveryState: nextDeliveryState,
            retryCount: nextRetryCount,
            status: nextStatus,
            payloadJson: nextPayloadJson,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        const ledger = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F13_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_CLOUDEVENT_OUTBOX",
          payload: {
            previousDeliveryState: currentDeliveryState,
            deliveryState: updated.deliveryState,
            retryCount: updated.retryCount,
            status: updated.status,
            version: updated.version,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F13_EVENT_TYPE,
          source: F13_ROUTE_KEY,
          subject: updated.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: updated.id,
            eventType: updated.eventType,
            targetWorkflow: updated.targetWorkflow,
            deliveryState: updated.deliveryState,
            retryCount: updated.retryCount,
            status: updated.status,
            version: updated.version,
            ledgerHash: ledger.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F13_FEATURE_CODE,
          item: serializeF13(updated),
          ...(transition ? { transition } : {}),
          event,
        });
      } catch (err) {
        return handleDomainError(
          err,
          auth.principal.tenantId,
          runtime,
          "PERSISTENCE_ERROR",
          "Update failed",
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const url = new URL(req.url);
      const id = (url.searchParams.get("id") || "").trim();
      if (!id) {
        return jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Missing id param." } },
          400,
        );
      }

      try {
        const deleted = await runtime.repos.f13Outbox.deleteById(
          auth.principal.tenantId,
          id,
        );
        if (!deleted) {
          throw new EntityNotFoundError("Outbox event not found.");
        }

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F13_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "DELETE_CLOUDEVENT_OUTBOX",
          payload: { deleted: true },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({ feature: F13_FEATURE_CODE, deleted: true, id });
      } catch (err) {
        return handleDomainError(
          err,
          auth.principal.tenantId,
          runtime,
          "PERSISTENCE_ERROR",
          "Delete failed",
        );
      }
    },
  };
}
