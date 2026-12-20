import {
  authorizeBatch11Request,
  extractBatch11TenantId,
  getR29Batch11Runtime,
  type R29Batch11Runtime,
} from "@/lib/r29/batch11/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  computePromoAuditChecksum,
  computePromoRequestHash,
  evaluatePromoLeakVelocity,
  isPromoPlatform,
  normalizePromoCode,
  signPromoAttributionReceipt,
  type PromoLeakEvaluation,
  type PromoPlatform,
} from "@/lib/r29/promo-code-attribution/service";

const FEATURE_CODE = "R29-F53";
const DEFAULT_VELOCITY_CAP_RPM = 60;
const MAX_LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 50;

interface JsonObject {
  [key: string]: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function parseJsonObject(
  req: Request,
): Promise<{ ok: true; data: JsonObject } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    };
  }
  if (!isJsonObject(raw)) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_BODY",
            message: "Request body must be a JSON object.",
          },
        },
        400,
      ),
    };
  }
  return { ok: true, data: raw };
}

function deriveDefaultStatus(leakEvaluation: PromoLeakEvaluation): string {
  if (leakEvaluation.action === "pause_code") {
    return "paused";
  }
  if (leakEvaluation.action === "throttle") {
    return "throttled";
  }
  return "active";
}

function extractIdempotencyKey(req: Request, body: JsonObject): string {
  const fromHeader =
    req.headers.get("idempotency-key") ??
    req.headers.get("x-idempotency-key") ??
    "";
  if (fromHeader.trim().length > 0) {
    return fromHeader.trim();
  }
  if (typeof body.idempotencyKey === "string") {
    return body.idempotencyKey.trim();
  }
  return "";
}

function parseNonNegativeNumber(
  value: unknown,
  fallback: number,
): number | null {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function parsePositiveInt(value: unknown, fallback: number): number | null {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    return null;
  }
  return value;
}

function toRecordPayload(value: unknown): JsonObject {
  return isJsonObject(value) ? value : {};
}

export interface F53RouteHandlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF53Handlers(
  runtimeProvider: () => R29Batch11Runtime = () => getR29Batch11Runtime(),
): F53RouteHandlers {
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

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim() ?? "";

    if (id.length > 0) {
      const item = await runtime.repos.f53PromoCodes.findById(
        auth.principal.tenantId,
        id,
      );
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Promo code attribution record not found.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item }, 200);
    }

    const rawLimit = Number(url.searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_LIST_LIMIT)
        : DEFAULT_LIST_LIMIT;

    const items = await runtime.repos.f53PromoCodes.listByTenant(
      auth.principal.tenantId,
      limit,
    );
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  }

  async function POST(req: Request): Promise<Response> {
    const parsed = await parseJsonObject(req);
    if (!parsed.ok) {
      return parsed.response;
    }
    const body = parsed.data;

    const runtime = runtimeProvider();
    const bodyTenantId =
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined;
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

    const rawPromoCode =
      typeof body.promoCode === "string" ? body.promoCode : "";
    const promoCode = normalizePromoCode(rawPromoCode);
    if (promoCode.length === 0) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_PROMO_CODE",
            message: "promoCode must contain valid alphanumeric characters.",
          },
        },
        400,
      );
    }

    const partnerId =
      typeof body.partnerId === "string" ? body.partnerId.trim() : "";
    if (partnerId.length === 0) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_PARTNER_ID",
            message: "partnerId is required.",
          },
        },
        400,
      );
    }

    const rawPlatform =
      typeof body.platform === "string"
        ? body.platform.trim().toLowerCase()
        : "";
    if (!isPromoPlatform(rawPlatform)) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_PLATFORM",
            message: "platform must be one of stripe, shopify, razorpay.",
          },
        },
        400,
      );
    }
    const platform: PromoPlatform = rawPlatform;

    const velocityCapRpm = parsePositiveInt(
      body.velocityCapRpm,
      DEFAULT_VELOCITY_CAP_RPM,
    );
    if (velocityCapRpm === null) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_VELOCITY_CAP",
            message: "velocityCapRpm must be a positive integer.",
          },
        },
        400,
      );
    }

    const redemptionsPerMinute = parseNonNegativeNumber(
      body.redemptionsPerMinute,
      0,
    );
    if (redemptionsPerMinute === null) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_REDEMPTIONS_PER_MINUTE",
            message: "redemptionsPerMinute must be a non-negative number.",
          },
        },
        400,
      );
    }

    const distinctCardBinCount = parseNonNegativeNumber(
      body.distinctCardBinCount,
      0,
    );
    if (
      distinctCardBinCount === null ||
      !Number.isInteger(distinctCardBinCount)
    ) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_CARD_BIN_COUNT",
            message: "distinctCardBinCount must be a non-negative integer.",
          },
        },
        400,
      );
    }

    const leakEvaluation = evaluatePromoLeakVelocity({
      redemptionsPerMinute,
      velocityCapRpm,
      distinctCardBinCount,
    });

    const status =
      typeof body.status === "string" && body.status.trim().length > 0
        ? body.status.trim()
        : deriveDefaultStatus(leakEvaluation);

    const extraPayload = isJsonObject(body.payload) ? body.payload : {};

    const idempKey = extractIdempotencyKey(req, body);
    const requestHash = computePromoRequestHash({
      tenantId: auth.principal.tenantId,
      promoCode,
      partnerId,
      platform,
      velocityCapRpm,
      redemptionsPerMinute,
      distinctCardBinCount,
      status,
      payload: extraPayload,
    });

    if (idempKey.length > 0) {
      const existingIdemp = await runtime.repos.idempotency.find(
        auth.principal.tenantId,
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
                  "Idempotency key was already used with a different request payload.",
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

    const receiptSignature = signPromoAttributionReceipt({
      tenantId: auth.principal.tenantId,
      promoCode,
      partnerId,
      platform,
      signingSecret: runtime.signingSecret,
    });

    const auditChecksum = computePromoAuditChecksum({
      tenantId: auth.principal.tenantId,
      promoCode,
      partnerId,
      platform,
      velocityCapRpm,
      leakAlerted: leakEvaluation.leakAlerted,
      status,
    });

    const created = await runtime.repos.f53PromoCodes.create({
      tenantId: auth.principal.tenantId,
      idempotencyKey: idempKey.length > 0 ? idempKey : null,
      promoCode,
      partnerId,
      platform,
      velocityCapRpm,
      leakAlerted: leakEvaluation.leakAlerted,
      status,
      payloadJson: {
        ...extraPayload,
        redemptionsPerMinute,
        distinctCardBinCount,
        leakEvaluation,
        receiptSignature,
      },
      auditChecksum,
      version: 1,
      createdBy: auth.principal.actorId,
      updatedBy: auth.principal.actorId,
    });

    await runtime.repos.auditLedger.append({
      tenantId: auth.principal.tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId: auth.principal.actorId,
      action: "create",
      amountCents: 0,
      payload: {
        promoCode,
        partnerId,
        platform,
        velocityCapRpm,
        leakAlerted: leakEvaluation.leakAlerted,
        severity: leakEvaluation.severity,
        leakAction: leakEvaluation.action,
        status,
      },
    });

    const responseBody = {
      feature: FEATURE_CODE,
      item: created,
      leakEvaluation,
      receiptSignature,
    };

    if (idempKey.length > 0) {
      await runtime.repos.idempotency.save({
        tenantId: auth.principal.tenantId,
        routeKey: FEATURE_CODE,
        idempKey,
        requestHash,
        responseCode: 201,
        responseJson: responseBody,
      });
    }

    return jsonResponse(responseBody, 201);
  }

  async function PATCH(req: Request): Promise<Response> {
    const parsed = await parseJsonObject(req);
    if (!parsed.ok) {
      return parsed.response;
    }
    const body = parsed.data;

    const runtime = runtimeProvider();
    const bodyTenantId =
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined;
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

    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (id.length === 0) {
      return jsonResponse(
        { error: { code: "INVALID_ID", message: "id is required." } },
        400,
      );
    }

    const expectedVersion = parsePositiveInt(body.expectedVersion, 0);
    if (expectedVersion === null || expectedVersion <= 0) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_EXPECTED_VERSION",
            message: "expectedVersion must be a positive integer.",
          },
        },
        400,
      );
    }

    const existing = await runtime.repos.f53PromoCodes.findById(
      auth.principal.tenantId,
      id,
    );
    if (!existing) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Promo code attribution record not found.",
          },
        },
        404,
      );
    }

    const existingPayload = toRecordPayload(existing.payloadJson);

    const promoCode =
      typeof body.promoCode === "string"
        ? normalizePromoCode(body.promoCode)
        : existing.promoCode;
    if (promoCode.length === 0) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_PROMO_CODE",
            message: "promoCode must contain valid alphanumeric characters.",
          },
        },
        400,
      );
    }

    const partnerId =
      typeof body.partnerId === "string"
        ? body.partnerId.trim()
        : existing.partnerId;
    if (partnerId.length === 0) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_PARTNER_ID",
            message: "partnerId must be non-empty.",
          },
        },
        400,
      );
    }

    const candidatePlatform =
      typeof body.platform === "string"
        ? body.platform.trim().toLowerCase()
        : existing.platform;
    if (!isPromoPlatform(candidatePlatform)) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_PLATFORM",
            message: "platform must be one of stripe, shopify, razorpay.",
          },
        },
        400,
      );
    }
    const platform: PromoPlatform = candidatePlatform;

    const velocityCapRpm = parsePositiveInt(
      body.velocityCapRpm,
      existing.velocityCapRpm,
    );
    if (velocityCapRpm === null) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_VELOCITY_CAP",
            message: "velocityCapRpm must be a positive integer.",
          },
        },
        400,
      );
    }

    const prevRpm =
      typeof existingPayload.redemptionsPerMinute === "number"
        ? existingPayload.redemptionsPerMinute
        : 0;
    const redemptionsPerMinute = parseNonNegativeNumber(
      body.redemptionsPerMinute,
      prevRpm,
    );
    if (redemptionsPerMinute === null) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_REDEMPTIONS_PER_MINUTE",
            message: "redemptionsPerMinute must be a non-negative number.",
          },
        },
        400,
      );
    }

    const prevBins =
      typeof existingPayload.distinctCardBinCount === "number"
        ? existingPayload.distinctCardBinCount
        : 0;
    const distinctCardBinCount = parseNonNegativeNumber(
      body.distinctCardBinCount,
      prevBins,
    );
    if (
      distinctCardBinCount === null ||
      !Number.isInteger(distinctCardBinCount)
    ) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_CARD_BIN_COUNT",
            message: "distinctCardBinCount must be a non-negative integer.",
          },
        },
        400,
      );
    }

    const leakEvaluation = evaluatePromoLeakVelocity({
      redemptionsPerMinute,
      velocityCapRpm,
      distinctCardBinCount,
    });

    const status =
      typeof body.status === "string" && body.status.trim().length > 0
        ? body.status.trim()
        : deriveDefaultStatus(leakEvaluation);

    const receiptSignature = signPromoAttributionReceipt({
      tenantId: auth.principal.tenantId,
      promoCode,
      partnerId,
      platform,
      signingSecret: runtime.signingSecret,
    });

    const auditChecksum = computePromoAuditChecksum({
      tenantId: auth.principal.tenantId,
      promoCode,
      partnerId,
      platform,
      velocityCapRpm,
      leakAlerted: leakEvaluation.leakAlerted,
      status,
    });

    const extraPayload = isJsonObject(body.payload) ? body.payload : {};

    try {
      const updated = await runtime.repos.f53PromoCodes.updateOptimistic({
        tenantId: auth.principal.tenantId,
        id,
        expectedVersion,
        data: {
          promoCode,
          partnerId,
          platform,
          velocityCapRpm,
          leakAlerted: leakEvaluation.leakAlerted,
          status,
          payloadJson: {
            ...existingPayload,
            ...extraPayload,
            redemptionsPerMinute,
            distinctCardBinCount,
            leakEvaluation,
            receiptSignature,
          },
          auditChecksum,
          updatedBy: auth.principal.actorId,
        },
      });

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: "update",
        amountCents: 0,
        payload: {
          promoCode,
          partnerId,
          platform,
          velocityCapRpm,
          leakAlerted: leakEvaluation.leakAlerted,
          severity: leakEvaluation.severity,
          leakAction: leakEvaluation.action,
          status,
          expectedVersion,
          newVersion: updated.version,
        },
      });

      return jsonResponse(
        {
          feature: FEATURE_CODE,
          item: updated,
          leakEvaluation,
          receiptSignature,
        },
        200,
      );
    } catch (error) {
      if (error instanceof OptimisticLockConflictError) {
        return jsonResponse(
          {
            error: { code: "OPTIMISTIC_LOCK_CONFLICT", message: error.message },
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
      throw error;
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch11TenantId(req);
    const auth = await authorizeBatch11Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim() ?? "";
    if (id.length === 0) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_ID",
            message: "Query parameter id is required.",
          },
        },
        400,
      );
    }

    const deleted = await runtime.repos.f53PromoCodes.deleteById(
      auth.principal.tenantId,
      id,
    );
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Promo code attribution record not found.",
          },
        },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId: auth.principal.tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId: auth.principal.actorId,
      action: "delete",
      amountCents: 0,
      payload: { id },
    });

    return jsonResponse({ feature: FEATURE_CODE, deleted: true, id }, 200);
  }

  return { GET, POST, PATCH, DELETE };
}

export const { GET, POST, PATCH, DELETE } = createF53Handlers();
