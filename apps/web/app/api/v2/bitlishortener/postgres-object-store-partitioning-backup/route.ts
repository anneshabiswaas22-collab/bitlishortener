import {
  authorizeBatch4Request,
  extractBatch4TenantId,
  getR29Batch4Runtime,
  type R29Batch4Runtime,
} from "@/lib/r29/batch4/composition-root";
import {
  F17_FEATURE_CODE,
  StorageDomainError,
  createStoragePartition,
  deleteStoragePartition,
  f17CreateSchema,
  f17PatchSchema,
  listStoragePartitions,
  updateStoragePartition,
} from "@/lib/r29/db/storage/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

export const dynamic = "force-dynamic";

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF17Handlers(
  getRuntime: () => R29Batch4Runtime = getR29Batch4Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch4TenantId(req);
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await listStoragePartitions({
          runtime,
          tenantId: auth.principal.tenantId,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F17_FEATURE_CODE,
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
                  : "Failed to list storage partitions.",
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

      const parsed = f17CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F17 storage partition payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch4TenantId(req, input.workspaceId);
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        const result = await createStoragePartition({
          runtime,
          tenantId,
          actorId: auth.principal.actorId,
          input,
          idempotencyKey,
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        if (result.idempotentReplay && result.replayedPayload) {
          return jsonResponse(
            {
              ...result.replayedPayload,
              idempotentReplay: true,
            },
            result.responseCode,
          );
        }

        return jsonResponse(
          {
            feature: result.feature,
            item: result.item,
            partitionPlan: result.partitionPlan,
            retentionPolicy: result.retentionPolicy,
            event: result.event,
          },
          result.responseCode,
        );
      } catch (error) {
        if (error instanceof StorageDomainError) {
          return jsonResponse(
            {
              error: {
                code: error.code,
                message: error.message,
                ...(error.details ? { details: error.details } : {}),
              },
            },
            error.status,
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
                  : "Failed to create storage partition.",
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

      const parsed = f17PatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F17 storage partition update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch4TenantId(req, input.workspaceId);
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;

      try {
        const result = await updateStoragePartition({
          runtime,
          tenantId,
          actorId: auth.principal.actorId,
          input,
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: result.feature,
            item: result.item,
            retentionPolicy: result.retentionPolicy,
            checksumVerified: result.checksumVerified,
            event: result.event,
          },
          200,
        );
      } catch (error) {
        if (error instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: error.message } },
            409,
          );
        }
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        if (error instanceof StorageDomainError) {
          return jsonResponse(
            {
              error: {
                code: error.code,
                message: error.message,
                ...(error.details ? { details: error.details } : {}),
              },
            },
            error.status,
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
                  : "Failed to update storage partition.",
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
      const requestedTenantId = extractBatch4TenantId(req);

      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Query id is required." } },
          400,
        );
      }

      const tenantId = auth.principal.tenantId;

      try {
        const result = await deleteStoragePartition({
          runtime,
          tenantId,
          actorId: auth.principal.actorId,
          id,
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: result.feature,
            deleted: result.deleted,
            id: result.id,
            event: result.event,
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
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete storage partition.",
            },
          },
          500,
        );
      }
    },
  };
}

export async function GET(req: Request): Promise<Response> {
  return createF17Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF17Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF17Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF17Handlers().DELETE(req);
}
