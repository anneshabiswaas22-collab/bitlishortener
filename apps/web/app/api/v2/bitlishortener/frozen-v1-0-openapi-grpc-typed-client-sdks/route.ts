import {
  authorizeBatch4Request,
  extractBatch4TenantId,
  getR29Batch4Runtime,
  type R29Batch4Runtime,
} from "@/lib/r29/batch4/composition-root";
import {
  createSdkContract,
  deleteSdkContract,
  F16_FEATURE_CODE,
  f16CreateSchema,
  f16PatchSchema,
  IdempotencyConflictError,
  listSdkContracts,
  updateSdkContract,
} from "@/lib/r29/sdk/v1/service";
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

export function createF16Handlers(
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

      const url = new URL(req.url);
      const rawLimit = url.searchParams.get("limit");
      const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
      const limit = Number.isFinite(parsedLimit) ? parsedLimit : 50;

      try {
        const rows = await listSdkContracts(
          runtime,
          auth.principal.tenantId,
          limit,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F16_FEATURE_CODE,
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
                  : "Failed to list SDK contracts.",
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

      const parsed = f16CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F16 SDK contract payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        const result = await createSdkContract(runtime, {
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          input,
          idempotencyKey,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(result.body, result.statusCode);
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return jsonResponse(
            {
              error: {
                code: error.code,
                message: error.message,
              },
            },
            409,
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
                  : "Failed to create SDK contract.",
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

      const parsed = f16PatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F16 SDK contract update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch4Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const result = await updateSdkContract(runtime, {
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          input,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F16_FEATURE_CODE,
            item: result.item,
            contractDigestSha256: result.contractDigestSha256,
            compatibilityReport: result.compatibilityReport,
            sdkManifest: result.sdkManifest,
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
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to update SDK contract.",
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

      if (!id || id.length > 128) {
        return jsonResponse(
          {
            error: {
              code: "MISSING_ID",
              message: "Valid query parameter id is required.",
            },
          },
          400,
        );
      }

      try {
        const result = await deleteSdkContract(runtime, {
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          id,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F16_FEATURE_CODE,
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
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete SDK contract.",
            },
          },
          500,
        );
      }
    },
  };
}

export async function GET(req: Request): Promise<Response> {
  return createF16Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF16Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF16Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF16Handlers().DELETE(req);
}
