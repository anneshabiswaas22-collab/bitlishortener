import {
  authorizeBatch4Request,
  extractBatch4TenantId,
  getR29Batch4Runtime,
  type R29Batch4Runtime,
} from "@/lib/r29/batch4/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  createImporterJob,
  deleteImporterJob,
  F19ServiceError,
  f19CreateSchema,
  f19PatchSchema,
  listImporterJobs,
  updateImporterJob,
} from "@/lib/r29/ux/onboarding/service";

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

export function createF19Handlers(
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
        const result = await listImporterJobs({
          runtime,
          tenantId: auth.principal.tenantId,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(result, 200);
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to list importer jobs.",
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

      const parsed = f19CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F19 importer job payload.",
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

      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        const result = await createImporterJob({
          runtime,
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          input,
          idempotencyKey,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(result.body, result.status);
      } catch (error) {
        if (error instanceof F19ServiceError) {
          return jsonResponse(
            {
              error: {
                code: error.code,
                message: error.message,
                ...(error.details !== undefined
                  ? { details: error.details }
                  : {}),
              },
            },
            error.status,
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
                  : "Failed to create importer job.",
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

      const parsed = f19PatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F19 importer job update payload.",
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

      try {
        const result = await updateImporterJob({
          runtime,
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          input,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(result, 200);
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
        if (error instanceof F19ServiceError) {
          return jsonResponse(
            {
              error: {
                code: error.code,
                message: error.message,
                ...(error.details !== undefined
                  ? { details: error.details }
                  : {}),
              },
            },
            error.status,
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
                  : "Failed to update importer job.",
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

      try {
        const result = await deleteImporterJob({
          runtime,
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          id,
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(result, 200);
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
                  : "Failed to delete importer job.",
            },
          },
          500,
        );
      }
    },
  };
}

export async function GET(req: Request): Promise<Response> {
  return createF19Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF19Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF19Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF19Handlers().DELETE(req);
}
