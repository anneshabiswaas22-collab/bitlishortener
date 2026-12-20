import { createHash } from "node:crypto";
import {
  authorizeBatch12Request,
  extractBatch12TenantId,
  getR29Batch12Runtime,
  type R29Batch12Runtime,
} from "@/lib/r29/batch12/composition-root";
import {
  MAX_BULK_BATCH_ROWS,
  planBulkLinkQrBatch,
  signBulkExportUrl,
} from "@/lib/r29/bulk-link-qr-factory/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

const FEATURE_CODE = "R29-F59";
const DEFAULT_EXPORT_TTL_SECONDS = 3600;

interface JsonObject {
  [key: string]: unknown;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256Hex(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value), "utf8")
    .digest("hex");
}

async function parseJsonBody(req: Request): Promise<JsonObject | null> {
  try {
    const parsed: unknown = await req.json();
    return isJsonObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readStringField(obj: JsonObject, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" && val.trim().length > 0
    ? val.trim()
    : undefined;
}

function readNumberField(obj: JsonObject, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function readBooleanField(
  obj: JsonObject,
  key: string,
  fallback: boolean,
): boolean {
  const val = obj[key];
  return typeof val === "boolean" ? val : fallback;
}

export interface F59RouteHandlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF59Handlers(
  runtimeProvider: () => R29Batch12Runtime = () => getR29Batch12Runtime(),
): F59RouteHandlers {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const requestedTenantId = extractBatch12TenantId(req);

    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const id = url.searchParams.get("id")?.trim();

    if (id) {
      const item = await runtime.repos.f59BulkFactory.findById(tenantId, id);
      if (!item) {
        return ((b: unknown, init?: ResponseInit) =>
          new Response(JSON.stringify(b), {
            status: init?.status ?? 200,
            headers: {
              "Content-Type": "application/json",
              ...(init?.headers ?? {}),
            },
          }))(
          {
            feature: FEATURE_CODE,
            error: {
              code: "NOT_FOUND",
              message: "Bulk batch record not found.",
            },
          },
          { status: 404 },
        );
      }
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))({
        feature: FEATURE_CODE,
        item,
      });
    }

    const limitParam = Number(url.searchParams.get("limit") ?? "50");
    const limit =
      Number.isFinite(limitParam) && limitParam >= 1
        ? Math.min(Math.trunc(limitParam), 200)
        : 50;

    const items = await runtime.repos.f59BulkFactory.listByTenant(
      tenantId,
      limit,
    );

    return ((b: unknown, init?: ResponseInit) =>
      new Response(JSON.stringify(b), {
        status: init?.status ?? 200,
        headers: {
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      }))({
      feature: FEATURE_CODE,
      items,
      maxBatchRows: MAX_BULK_BATCH_ROWS,
    });
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const body = await parseJsonBody(req);
    if (!body) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "INVALID_JSON",
            message: "Request body must be a valid JSON object.",
          },
        },
        { status: 400 },
      );
    }

    const requestedTenantId = extractBatch12TenantId(
      req,
      readStringField(body, "workspaceId") ?? readStringField(body, "tenantId"),
    );

    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const idempKey =
      req.headers.get("idempotency-key")?.trim() ||
      req.headers.get("x-idempotency-key")?.trim() ||
      readStringField(body, "idempotencyKey") ||
      "";
    const requestHash = sha256Hex({ tenantId, body });

    if (idempKey) {
      const existing = await runtime.repos.idempotency.find(
        tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return ((b: unknown, init?: ResponseInit) =>
            new Response(JSON.stringify(b), {
              status: init?.status ?? 200,
              headers: {
                "Content-Type": "application/json",
                ...(init?.headers ?? {}),
              },
            }))(
            {
              feature: FEATURE_CODE,
              error: {
                code: "IDEMPOTENCY_CONFLICT",
                message:
                  "Idempotency key was already used with a different request payload.",
              },
            },
            { status: 409 },
          );
        }
        return ((b: unknown, init?: ResponseInit) =>
          new Response(JSON.stringify(b), {
            status: init?.status ?? 200,
            headers: {
              "Content-Type": "application/json",
              ...(init?.headers ?? {}),
            },
          }))(existing.responseJson, {
          status: existing.responseCode,
          headers: { "X-Idempotency-Replay": "true" },
        });
      }
    }

    const rowCount = readNumberField(body, "rowCount");
    const includeQrVectors = readBooleanField(body, "includeQrVectors", true);
    const chunkSize = readNumberField(body, "chunkSize");

    if (rowCount === undefined) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "VALIDATION_ERROR",
            message: "rowCount is required and must be a finite number.",
          },
        },
        { status: 400 },
      );
    }

    const batchPlan = planBulkLinkQrBatch({
      rowCount,
      includeQrVectors,
      chunkSize,
    });

    if (!batchPlan.valid) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "BATCH_LIMIT_EXCEEDED",
            message: batchPlan.reason ?? "Invalid bulk batch parameters.",
          },
          batchPlan,
        },
        { status: 422 },
      );
    }

    const batchKey =
      readStringField(body, "batchKey") ??
      `batch_${tenantId}_${Date.now()}_${rowCount}`;
    const ttlSecondsRaw = readNumberField(body, "exportTtlSeconds");
    const ttlSeconds =
      ttlSecondsRaw !== undefined && ttlSecondsRaw > 0
        ? Math.trunc(ttlSecondsRaw)
        : DEFAULT_EXPORT_TTL_SECONDS;
    const expiresAtEpochSec = Math.floor(Date.now() / 1000) + ttlSeconds;

    const signedExportSig = signBulkExportUrl({
      tenantId,
      batchKey,
      expiresAtEpochSec,
      signingSecret: runtime.signingSecret,
    });

    const status = readStringField(body, "status") ?? "QUEUED";
    const payloadJson: JsonObject = {
      includeQrVectors,
      chunkSize: chunkSize ?? null,
      chunkCount: batchPlan.chunkCount,
      estimatedDurationMs: batchPlan.estimatedDurationMs,
      expiresAtEpochSec,
      metadata: isJsonObject(body.metadata) ? body.metadata : {},
    };
    const auditChecksum = sha256Hex({
      tenantId,
      batchKey,
      rowCount: batchPlan.rowCount,
      lazyHydration: batchPlan.lazyHydration,
      signedExportSig,
      status,
    });

    const created = await runtime.repos.f59BulkFactory.create({
      tenantId,
      idempotencyKey: idempKey || null,
      batchKey,
      rowCount: batchPlan.rowCount,
      lazyHydration: batchPlan.lazyHydration,
      signedExportSig,
      status,
      payloadJson,
      auditChecksum,
      version: 1,
      createdBy: actorId,
      updatedBy: actorId,
    });

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId,
      action: "CREATE_BULK_BATCH",
      amountCents: 0,
      payload: {
        batchKey,
        rowCount: batchPlan.rowCount,
        lazyHydration: batchPlan.lazyHydration,
        chunkCount: batchPlan.chunkCount,
        estimatedDurationMs: batchPlan.estimatedDurationMs,
      },
    });

    const responsePayload = {
      feature: FEATURE_CODE,
      item: created,
      batchPlan,
      signedExportSig,
    };

    if (idempKey) {
      await runtime.repos.idempotency.save({
        tenantId,
        routeKey: FEATURE_CODE,
        idempKey,
        requestHash,
        responseCode: 201,
        responseJson: responsePayload,
      });
    }

    return ((b: unknown, init?: ResponseInit) =>
      new Response(JSON.stringify(b), {
        status: init?.status ?? 200,
        headers: {
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      }))(responsePayload, { status: 201 });
  }

  async function PATCH(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const body = await parseJsonBody(req);
    if (!body) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "INVALID_JSON",
            message: "Request body must be a valid JSON object.",
          },
        },
        { status: 400 },
      );
    }

    const requestedTenantId = extractBatch12TenantId(
      req,
      readStringField(body, "workspaceId") ?? readStringField(body, "tenantId"),
    );

    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const id = readStringField(body, "id");
    const expectedVersion = readNumberField(body, "expectedVersion");

    if (
      !id ||
      expectedVersion === undefined ||
      !Number.isInteger(expectedVersion)
    ) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "VALIDATION_ERROR",
            message: "id and integer expectedVersion are required.",
          },
        },
        { status: 400 },
      );
    }

    const updateData: JsonObject = {
      updatedBy: actorId,
    };

    const nextStatus = readStringField(body, "status");
    if (nextStatus !== undefined) {
      updateData.status = nextStatus;
    }

    const nextBatchKey = readStringField(body, "batchKey");
    if (nextBatchKey !== undefined) {
      updateData.batchKey = nextBatchKey;
    }

    const nextRowCount = readNumberField(body, "rowCount");
    if (nextRowCount !== undefined) {
      const includeQrVectors = readBooleanField(body, "includeQrVectors", true);
      const chunkSize = readNumberField(body, "chunkSize");
      const batchPlan = planBulkLinkQrBatch({
        rowCount: nextRowCount,
        includeQrVectors,
        chunkSize,
      });
      if (!batchPlan.valid) {
        return ((b: unknown, init?: ResponseInit) =>
          new Response(JSON.stringify(b), {
            status: init?.status ?? 200,
            headers: {
              "Content-Type": "application/json",
              ...(init?.headers ?? {}),
            },
          }))(
          {
            feature: FEATURE_CODE,
            error: {
              code: "BATCH_LIMIT_EXCEEDED",
              message: batchPlan.reason ?? "Invalid bulk batch parameters.",
            },
            batchPlan,
          },
          { status: 422 },
        );
      }
      updateData.rowCount = batchPlan.rowCount;
      updateData.lazyHydration = batchPlan.lazyHydration;
    }

    if (isJsonObject(body.payloadJson)) {
      updateData.payloadJson = body.payloadJson;
    }

    updateData.auditChecksum = sha256Hex({
      tenantId,
      id,
      expectedVersion,
      updateData,
    });

    try {
      const updated = await runtime.repos.f59BulkFactory.updateOptimistic({
        tenantId,
        id,
        expectedVersion,
        data: updateData,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "UPDATE_BULK_BATCH",
        amountCents: 0,
        payload: {
          expectedVersion,
          newVersion: updated.version,
          status: updated.status,
          rowCount: updated.rowCount,
        },
      });

      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))({
        feature: FEATURE_CODE,
        item: updated,
      });
    } catch (error) {
      if (error instanceof OptimisticLockConflictError) {
        return ((b: unknown, init?: ResponseInit) =>
          new Response(JSON.stringify(b), {
            status: init?.status ?? 200,
            headers: {
              "Content-Type": "application/json",
              ...(init?.headers ?? {}),
            },
          }))(
          {
            feature: FEATURE_CODE,
            error: {
              code: "OPTIMISTIC_LOCK_CONFLICT",
              message: error.message,
            },
          },
          { status: 409 },
        );
      }
      if (error instanceof EntityNotFoundError) {
        return ((b: unknown, init?: ResponseInit) =>
          new Response(JSON.stringify(b), {
            status: init?.status ?? 200,
            headers: {
              "Content-Type": "application/json",
              ...(init?.headers ?? {}),
            },
          }))(
          {
            feature: FEATURE_CODE,
            error: {
              code: "NOT_FOUND",
              message: error.message,
            },
          },
          { status: 404 },
        );
      }
      throw error;
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const body = await parseJsonBody(req);

    const requestedTenantId = extractBatch12TenantId(
      req,
      body
        ? (readStringField(body, "workspaceId") ??
            readStringField(body, "tenantId"))
        : undefined,
    );

    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const id =
      url.searchParams.get("id")?.trim() ||
      (body ? readStringField(body, "id") : undefined);

    if (!id) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "VALIDATION_ERROR",
            message: "id is required to delete a bulk batch.",
          },
        },
        { status: 400 },
      );
    }

    const deleted = await runtime.repos.f59BulkFactory.deleteById(tenantId, id);
    if (!deleted) {
      return ((b: unknown, init?: ResponseInit) =>
        new Response(JSON.stringify(b), {
          status: init?.status ?? 200,
          headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
          },
        }))(
        {
          feature: FEATURE_CODE,
          error: {
            code: "NOT_FOUND",
            message: "Bulk batch record not found.",
          },
        },
        { status: 404 },
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId,
      action: "DELETE_BULK_BATCH",
      amountCents: 0,
      payload: { id },
    });

    return ((b: unknown, init?: ResponseInit) =>
      new Response(JSON.stringify(b), {
        status: init?.status ?? 200,
        headers: {
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      }))({
      feature: FEATURE_CODE,
      deleted: true,
      id,
    });
  }

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF59Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
