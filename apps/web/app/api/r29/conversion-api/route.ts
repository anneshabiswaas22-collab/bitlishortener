import {
  authorizeBatch11Request,
  extractBatch11TenantId,
  getR29Batch11Runtime,
  type R29Batch11Runtime,
} from "@/lib/r29/batch11/composition-root";
import {
  buildVersionedCapiPayload,
  isCapiProvider,
  signCapiDispatchEnvelope,
  type CapiProvider,
} from "@/lib/r29/conversion-api/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  createCloudEvent10,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

const FEATURE_CODE = "R29-F54";
const ROUTE_SOURCE = "/api/r29/conversion-api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function readOptionalString(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const val = obj[key];
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function readRequiredString(
  obj: Record<string, unknown>,
  key: string,
): string | null {
  const val = readOptionalString(obj, key);
  return val ?? null;
}

async function parseJsonBody(
  req: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false }> {
  try {
    const parsed: unknown = await req.json();
    const record = asRecord(parsed);
    if (!record) {
      return { ok: false };
    }
    return { ok: true, data: record };
  } catch {
    return { ok: false };
  }
}

export interface F54Handlers {
  GET(req: Request): Promise<Response>;
  POST(req: Request): Promise<Response>;
  PATCH(req: Request): Promise<Response>;
  DELETE(req: Request): Promise<Response>;
}

export function createF54Handlers(
  runtimeProvider: () => R29Batch11Runtime = () => getR29Batch11Runtime(),
): F54Handlers {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch11TenantId(req);
    const auth = await authorizeBatch11Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId } = auth.principal;
    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();

    if (id) {
      const item = await runtime.repos.f54Capi.findById(tenantId, id);
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Conversion API pipeline not found.",
            },
          },
          404,
        );
      }
      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse({ feature: FEATURE_CODE, item });
    }

    const limitParam = url.searchParams.get("limit");
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 50;
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 200)
        : 50;

    const items = await runtime.repos.f54Capi.listByTenant(tenantId, limit);
    runtime.circuitBreaker.recordSuccess(tenantId);
    return jsonResponse({ feature: FEATURE_CODE, items });
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return jsonResponse(
        { error: { code: "INVALID_JSON", message: "Invalid JSON payload." } },
        400,
      );
    }

    const body = parsedBody.data;
    const bodyTenantId =
      readOptionalString(body, "workspaceId") ??
      readOptionalString(body, "tenantId");
    const requestedTenantId = extractBatch11TenantId(req, bodyTenantId);

    const auth = await authorizeBatch11Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId, actorId } = auth.principal;

    const pipelineKey = readRequiredString(body, "pipelineKey");
    const providerRaw = body.provider;
    const pixelId = readRequiredString(body, "pixelId");
    const eventName = readRequiredString(body, "eventName") ?? "Purchase";
    const eventId = readRequiredString(body, "eventId");
    const currency = readOptionalString(body, "currency") ?? "USD";
    const rawValueCents = body.valueCents;
    const valueCents =
      typeof rawValueCents === "number" && Number.isFinite(rawValueCents)
        ? Math.round(rawValueCents)
        : 0;
    const status = readOptionalString(body, "status") ?? "active";

    if (!pipelineKey || !pixelId || !eventId || !isCapiProvider(providerRaw)) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message:
              "Required fields: pipelineKey, pixelId, eventId, and provider (meta_v20 | google_ads_v17 | tiktok_v1_3).",
          },
        },
        400,
      );
    }

    if (valueCents < 0) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "valueCents must be a non-negative integer.",
          },
        },
        400,
      );
    }

    const provider: CapiProvider = providerRaw;
    const capiEnvelope = buildVersionedCapiPayload({
      provider,
      pixelId,
      eventName,
      eventId,
      valueCents,
      currency,
      email: readOptionalString(body, "email"),
      phone: readOptionalString(body, "phone"),
      clickId: readOptionalString(body, "clickId"),
    });

    const idempKey =
      req.headers.get("idempotency-key")?.trim() ||
      req.headers.get("x-idempotency-key")?.trim() ||
      readOptionalString(body, "idempotencyKey") ||
      "";

    const requestHash = sha256Canonical({
      tenantId,
      pipelineKey,
      provider,
      pixelId,
      eventName,
      eventId,
      valueCents,
      currency: currency.toUpperCase(),
      hashedUserData: capiEnvelope.hashedUserData,
    });

    if (idempKey) {
      const existingIdemp = await runtime.repos.idempotency.find(
        tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (existingIdemp) {
        if (existingIdemp.requestHash !== requestHash) {
          return jsonResponse(
            {
              error: {
                code: "IDEMPOTENCY_CONFLICT",
                message:
                  "Idempotency key already used with a different request payload.",
              },
            },
            409,
          );
        }
        return jsonResponse(
          existingIdemp.responseJson,
          existingIdemp.responseCode,
        );
      }
    }

    const dispatchSignature = signCapiDispatchEnvelope({
      tenantId,
      pipelineKey,
      eventId,
      signingSecret: runtime.signingSecret,
    });

    const auditChecksum = sha256Canonical({
      tenantId,
      pipelineKey,
      provider,
      pixelId,
      schemaVersion: capiEnvelope.schemaVersion,
      emqScore: capiEnvelope.emqScore,
      hashedUserData: capiEnvelope.hashedUserData,
      dispatchSignature,
    });

    const created = await runtime.repos.f54Capi.create({
      tenantId,
      idempotencyKey: idempKey || null,
      pipelineKey,
      provider,
      pixelId,
      emqScore: capiEnvelope.emqScore,
      status,
      payloadJson: capiEnvelope,
      auditChecksum,
      version: 1,
      createdBy: actorId,
      updatedBy: actorId,
    });

    const cloudEvent = createCloudEvent10({
      type: "com.bitlishortener.r29.f54.capi.dispatched",
      source: ROUTE_SOURCE,
      subject: created.id,
      tenantId,
      data: {
        id: created.id,
        pipelineKey,
        provider,
        pixelId,
        schemaVersion: capiEnvelope.schemaVersion,
        emqScore: capiEnvelope.emqScore,
        dispatchSignature,
      },
      signingSecret: runtime.signingSecret,
    });

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId,
      action: "create",
      amountCents: 0,
      payload: {
        pipelineKey,
        provider,
        pixelId,
        emqScore: capiEnvelope.emqScore,
        auditChecksum,
      },
    });

    const responseBody = {
      feature: FEATURE_CODE,
      item: created,
      capiEnvelope,
      dispatchSignature,
      cloudEvent,
    };

    if (idempKey) {
      await runtime.repos.idempotency.save({
        tenantId,
        routeKey: FEATURE_CODE,
        idempKey,
        requestHash,
        responseCode: 201,
        responseJson: responseBody,
      });
    }

    runtime.circuitBreaker.recordSuccess(tenantId);
    return jsonResponse(responseBody, 201);
  }

  async function PATCH(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return jsonResponse(
        { error: { code: "INVALID_JSON", message: "Invalid JSON payload." } },
        400,
      );
    }

    const body = parsedBody.data;
    const bodyTenantId =
      readOptionalString(body, "workspaceId") ??
      readOptionalString(body, "tenantId");
    const requestedTenantId = extractBatch11TenantId(req, bodyTenantId);

    const auth = await authorizeBatch11Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId, actorId } = auth.principal;
    const id = readRequiredString(body, "id");
    const expectedVersion = body.expectedVersion;

    if (
      !id ||
      typeof expectedVersion !== "number" ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "id and positive integer expectedVersion are required.",
          },
        },
        400,
      );
    }

    const updateData: Record<string, unknown> = {
      updatedBy: actorId,
    };

    const status = readOptionalString(body, "status");
    if (status) updateData.status = status;

    const pixelId = readOptionalString(body, "pixelId");
    if (pixelId) updateData.pixelId = pixelId;

    if (body.provider !== undefined) {
      if (!isCapiProvider(body.provider)) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message:
                "provider must be meta_v20, google_ads_v17, or tiktok_v1_3.",
            },
          },
          400,
        );
      }
      updateData.provider = body.provider;
    }

    if (typeof body.emqScore === "number" && Number.isFinite(body.emqScore)) {
      updateData.emqScore = Math.min(10, Math.max(0, body.emqScore));
    }

    updateData.auditChecksum = sha256Canonical({
      tenantId,
      id,
      expectedVersion,
      updateData,
    });

    try {
      const updated = await runtime.repos.f54Capi.updateOptimistic({
        tenantId,
        id,
        expectedVersion,
        data: updateData,
      });

      const cloudEvent = createCloudEvent10({
        type: "com.bitlishortener.r29.f54.capi.updated",
        source: ROUTE_SOURCE,
        subject: updated.id,
        tenantId,
        data: {
          id: updated.id,
          pipelineKey: updated.pipelineKey,
          provider: updated.provider,
          pixelId: updated.pixelId,
          emqScore: updated.emqScore,
          status: updated.status,
          version: updated.version,
        },
        signingSecret: runtime.signingSecret,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "update",
        amountCents: 0,
        payload: {
          expectedVersion,
          newVersion: updated.version,
          status: updated.status,
        },
      });

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse({
        feature: FEATURE_CODE,
        item: updated,
        cloudEvent,
      });
    } catch (error: unknown) {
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
          {
            error: {
              code: "NOT_FOUND",
              message: error.message,
            },
          },
          404,
        );
      }
      throw error;
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const queryId = url.searchParams.get("id")?.trim();
    let bodyTenantId: string | undefined;
    let bodyId: string | undefined;

    if (!queryId) {
      const parsedBody = await parseJsonBody(req);
      if (parsedBody.ok) {
        bodyTenantId =
          readOptionalString(parsedBody.data, "workspaceId") ??
          readOptionalString(parsedBody.data, "tenantId");
        bodyId = readOptionalString(parsedBody.data, "id");
      }
    }

    const requestedTenantId = extractBatch11TenantId(req, bodyTenantId);
    const auth = await authorizeBatch11Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId, actorId } = auth.principal;
    const id = queryId || bodyId;
    if (!id) {
      return jsonResponse(
        { error: { code: "VALIDATION_ERROR", message: "id is required." } },
        400,
      );
    }

    const deleted = await runtime.repos.f54Capi.deleteById(tenantId, id);
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Conversion API pipeline not found.",
          },
        },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId,
      action: "delete",
      amountCents: 0,
      payload: { id },
    });

    runtime.circuitBreaker.recordSuccess(tenantId);
    return jsonResponse({ feature: FEATURE_CODE, deleted: true, id });
  }

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF54Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
