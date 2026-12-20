import { z } from "zod";
import {
  authorizeBatch5Request,
  extractBatch5TenantId,
  getR29Batch5Runtime,
  type R29Batch5Runtime,
} from "@/lib/r29/batch5/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F22_FEATURE_CODE = "R29-F22";
export const F22_ROUTE_KEY =
  "/api/v2/bitlishortener/r11-crdt-multiplayer-co-editing-presence";
export const F22_EVENT_TYPE =
  "com.meridian.r29.r11_crdt_multiplayer_co_editing_presence.v1";

export const f22CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  docSlug: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  peerId: z.string().min(1).max(128),
  content: z.string().max(65536),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f22UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  peerId: z.string().min(1).max(128).optional(),
  peerLamportClock: z.number().int().min(0).optional(),
  content: z.string().max(65536).optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface CrdtMergeState {
  lamportClock: number;
  vectorClock: Record<string, number>;
  content: string;
  activePeers: string[];
  winnerPeerId: string;
}

export function mergeCrdtState(params: {
  currentClock: number;
  currentVectorClock: Record<string, number>;
  currentContent: string;
  currentPeers: string[];
  currentWinnerPeerId: string;
  incomingPeerId: string;
  incomingClock: number;
  incomingContent?: string;
}): CrdtMergeState {
  const nextClock = Math.max(params.currentClock, params.incomingClock) + 1;
  const nextVectorClock: Record<string, number> = {
    ...params.currentVectorClock,
    [params.incomingPeerId]: Math.max(
      params.currentVectorClock[params.incomingPeerId] ?? 0,
      params.incomingClock,
    ),
  };
  const peerSet = new Set([...params.currentPeers, params.incomingPeerId]);
  const incomingWins =
    params.incomingContent !== undefined &&
    (params.incomingClock > params.currentClock ||
      (params.incomingClock === params.currentClock &&
        params.incomingPeerId.localeCompare(params.currentWinnerPeerId) >= 0));

  return {
    lamportClock: nextClock,
    vectorClock: nextVectorClock,
    content: incomingWins
      ? (params.incomingContent as string)
      : params.currentContent,
    activePeers: Array.from(peerSet).sort(),
    winnerPeerId: incomingWins
      ? params.incomingPeerId
      : params.currentWinnerPeerId,
  };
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

export function createF22Handlers(
  getRuntime: () => R29Batch5Runtime = getR29Batch5Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f22Crdt.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F22_FEATURE_CODE,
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
                  : "Failed to list CRDT documents.",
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

      const parsed = f22CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F22 CRDT document payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey =
        req.headers.get("idempotency-key")?.trim() || undefined;

      try {
        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F22_ROUTE_KEY,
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

        const vectorClock: Record<string, number> = { [input.peerId]: 1 };
        const stateDigest = sha256Canonical({
          docSlug: input.docSlug,
          content: input.content,
          vectorClock,
        });
        const payloadJson = {
          content: input.content,
          vectorClock,
          activePeers: [input.peerId],
          winnerPeerId: input.peerId,
          stateDigest,
          metadata: input.metadata ?? {},
        };

        const created = await runtime.repos.f22Crdt.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          docSlug: input.docSlug,
          lamportClock: 1,
          activePeers: 1,
          status: "active",
          payloadJson,
          auditChecksum: stateDigest,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F22_EVENT_TYPE,
          source: F22_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            docSlug: created.docSlug,
            lamportClock: created.lamportClock,
            stateDigest,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F22_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "crdt.create",
          payload: { docSlug: created.docSlug, lamportClock: 1, stateDigest },
        });

        const responseBody = {
          feature: F22_FEATURE_CODE,
          tenantId,
          item: created,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F22_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: stateDigest,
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
                  : "Failed to create CRDT document.",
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

      const parsed = f22UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F22 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f22Crdt.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "CRDT document not found for tenant.",
              },
            },
            404,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const merged = mergeCrdtState({
          currentClock: current.lamportClock,
          currentVectorClock:
            (currentPayload.vectorClock as Record<string, number>) ?? {},
          currentContent:
            typeof currentPayload.content === "string"
              ? currentPayload.content
              : "",
          currentPeers: Array.isArray(currentPayload.activePeers)
            ? (currentPayload.activePeers as string[])
            : [],
          currentWinnerPeerId:
            typeof currentPayload.winnerPeerId === "string"
              ? currentPayload.winnerPeerId
              : auth.principal.actorId,
          incomingPeerId: input.peerId ?? auth.principal.actorId,
          incomingClock: input.peerLamportClock ?? current.lamportClock,
          incomingContent: input.content,
        });

        const stateDigest = sha256Canonical({
          docSlug: current.docSlug,
          content: merged.content,
          vectorClock: merged.vectorClock,
        });

        const updated = await runtime.repos.f22Crdt.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            lamportClock: merged.lamportClock,
            activePeers: merged.activePeers.length,
            status: input.status ?? current.status,
            payloadJson: {
              ...currentPayload,
              ...merged,
              stateDigest,
              metadata: input.metadata ?? currentPayload.metadata ?? {},
            },
            auditChecksum: stateDigest,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F22_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "crdt.merge",
          payload: {
            lamportClock: updated.lamportClock,
            activePeers: updated.activePeers,
            winnerPeerId: merged.winnerPeerId,
            stateDigest,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F22_FEATURE_CODE, tenantId, item: updated },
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
                  : "Failed to merge CRDT state.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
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
              message: "Query parameter 'id' is required.",
            },
          },
          400,
        );
      }

      try {
        await runtime.repos.f22Crdt.deleteById(auth.principal.tenantId, id);
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F22_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "crdt.delete",
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F22_FEATURE_CODE, deleted: true, id },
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
                  : "Failed to delete CRDT document.",
            },
          },
          500,
        );
      }
    },
  };
}
