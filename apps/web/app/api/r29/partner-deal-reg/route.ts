import {
  authorizeBatch10Request,
  extractBatch10TenantId,
  getR29Batch10Runtime,
  type R29Batch10Runtime,
} from "@/lib/r29/batch10/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  createCloudEvent10,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";
import {
  computeProspectDomainHash,
  detectChannelConflict,
  isDealStage,
  isValidDealStageTransition,
  signR26CrmSyncPayload,
  type DealStage,
} from "@/lib/r29/partner-deal-reg/service";

const FEATURE_CODE = "R29-F48";
const DEFAULT_OWNER_LOCK_DAYS = 90;
const MAX_OWNER_LOCK_DAYS = 365;
const MS_PER_DAY = 86_400_000;

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function getStringField(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const val = obj[key];
  return typeof val === "string" && val.trim().length > 0
    ? val.trim()
    : undefined;
}

function getNumberField(
  obj: Record<string, unknown>,
  key: string,
): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

export function createF48Handlers(
  runtimeProvider: () => R29Batch10Runtime = () => getR29Batch10Runtime(),
) {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch10TenantId(req);
    const auth = await authorizeBatch10Request({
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
      const item = await runtime.repos.f48DealReg.findById(tenantId, id);
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Deal registration not found.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item }, 200);
    }

    const items = await runtime.repos.f48DealReg.listByTenant(tenantId);
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      );
    }

    const body = asRecord(rawBody);
    if (!body) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_BODY",
            message: "Request body must be a JSON object.",
          },
        },
        400,
      );
    }

    const bodyTenantId =
      getStringField(body, "tenantId") ?? getStringField(body, "workspaceId");
    const requestedTenantId = extractBatch10TenantId(req, bodyTenantId);
    const auth = await authorizeBatch10Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { actorId, tenantId } = auth.principal;
    const idempKey =
      req.headers.get("idempotency-key")?.trim() ||
      getStringField(body, "idempotencyKey") ||
      "";
    const requestHash = sha256Canonical(body);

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
          {
            "X-Idempotent-Replay": "true",
          },
        );
      }
    }

    const dealKey = getStringField(body, "dealKey");
    const partnerId = getStringField(body, "partnerId");
    const prospectDomain = getStringField(body, "prospectDomain");
    const rawDomainHash = getStringField(body, "prospectDomainHash");
    const dealValueCents = getNumberField(body, "dealValueCents");

    if (!dealKey || !partnerId || (!prospectDomain && !rawDomainHash)) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message:
              "dealKey, partnerId, and prospectDomain (or prospectDomainHash) are required.",
          },
        },
        400,
      );
    }

    if (
      dealValueCents === undefined ||
      !Number.isInteger(dealValueCents) ||
      dealValueCents < 0
    ) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "dealValueCents must be a non-negative integer.",
          },
        },
        400,
      );
    }

    const requestedLockDays = getNumberField(body, "ownerLockDays");
    const ownerLockDays =
      requestedLockDays !== undefined
        ? Math.min(
            MAX_OWNER_LOCK_DAYS,
            Math.max(1, Math.floor(requestedLockDays)),
          )
        : DEFAULT_OWNER_LOCK_DAYS;

    const prospectDomainHash = prospectDomain
      ? computeProspectDomainHash(prospectDomain)
      : rawDomainHash!.toLowerCase();

    const now = new Date();
    const existingDeals = await runtime.repos.f48DealReg.listByTenant(tenantId);
    const channelConflict = detectChannelConflict({
      existingDeals,
      partnerId,
      prospectDomainHash,
      now,
    });

    const dealStage: DealStage = channelConflict.conflict
      ? "conflict_locked"
      : "registered";
    const status = channelConflict.conflict ? "conflict_locked" : "active";
    const ownerLockExpiresAt = new Date(
      now.getTime() + ownerLockDays * MS_PER_DAY,
    );

    const r26SyncSignature = signR26CrmSyncPayload({
      tenantId,
      dealKey,
      partnerId,
      dealValueCents,
      signingSecret: runtime.signingSecret,
    });

    const payloadJson: Record<string, unknown> = {
      dealKey,
      partnerId,
      prospectDomainHash,
      dealValueCents,
      dealStage,
      ownerLockDays,
      ownerLockExpiresAt: ownerLockExpiresAt.toISOString(),
      channelConflict,
      r26SyncSignature,
      metadata: asRecord(body.metadata) ?? {},
    };

    const auditChecksum = sha256Canonical({
      tenantId,
      dealKey,
      partnerId,
      prospectDomainHash,
      dealValueCents,
      dealStage,
      ownerLockExpiresAt: ownerLockExpiresAt.toISOString(),
      r26SyncSignature,
    });

    const created = await runtime.repos.f48DealReg.create({
      tenantId,
      idempotencyKey: idempKey || null,
      dealKey,
      partnerId,
      prospectDomainHash,
      dealValueCents,
      dealStage,
      ownerLockExpiresAt,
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
      action: channelConflict.conflict
        ? "deal_registered_conflict_locked"
        : "deal_registered",
      amountCents: dealValueCents,
      payload: {
        dealKey,
        partnerId,
        prospectDomainHash,
        dealStage,
        channelConflict,
        r26SyncSignature,
      },
    });

    const cloudEvent = createCloudEvent10({
      type: channelConflict.conflict
        ? "com.bitlishortener.r29.f48.deal.conflict_locked"
        : "com.bitlishortener.r29.f48.deal.registered",
      source: "/api/r29/partner-deal-reg",
      subject: created.id,
      tenantId,
      data: {
        dealId: created.id,
        dealKey,
        partnerId,
        dealStage,
        dealValueCents,
        channelConflict,
        r26SyncSignature,
      },
      signingSecret: runtime.signingSecret,
      now,
    });

    const responsePayload = {
      feature: FEATURE_CODE,
      item: created,
      channelConflict,
      r26SyncSignature,
      cloudEvent,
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

    return jsonResponse(responsePayload, 201);
  }

  async function PATCH(req: Request): Promise<Response> {
    const runtime = runtimeProvider();

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      );
    }

    const body = asRecord(rawBody);
    if (!body) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_BODY",
            message: "Request body must be a JSON object.",
          },
        },
        400,
      );
    }

    const bodyTenantId =
      getStringField(body, "tenantId") ?? getStringField(body, "workspaceId");
    const requestedTenantId = extractBatch10TenantId(req, bodyTenantId);
    const auth = await authorizeBatch10Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { actorId, tenantId } = auth.principal;
    const id = getStringField(body, "id");
    const expectedVersion = getNumberField(body, "expectedVersion");

    if (!id) {
      return jsonResponse(
        { error: { code: "VALIDATION_ERROR", message: "id is required." } },
        400,
      );
    }
    if (
      expectedVersion === undefined ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "expectedVersion must be a positive integer.",
          },
        },
        400,
      );
    }

    const existing = await runtime.repos.f48DealReg.findById(tenantId, id);
    if (!existing) {
      return jsonResponse(
        {
          error: { code: "NOT_FOUND", message: "Deal registration not found." },
        },
        404,
      );
    }

    const requestedStageRaw = getStringField(body, "dealStage");
    let nextStage: DealStage = isDealStage(existing.dealStage)
      ? existing.dealStage
      : "registered";

    if (requestedStageRaw !== undefined) {
      if (!isDealStage(requestedStageRaw)) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: `Invalid dealStage: ${requestedStageRaw}`,
            },
          },
          400,
        );
      }
      if (
        isDealStage(existing.dealStage) &&
        existing.dealStage !== requestedStageRaw &&
        !isValidDealStageTransition(existing.dealStage, requestedStageRaw)
      ) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_TRANSITION",
              message: `Invalid deal stage transition: ${existing.dealStage} -> ${requestedStageRaw}`,
            },
          },
          409,
        );
      }
      nextStage = requestedStageRaw;
    }

    const requestedValueCents = getNumberField(body, "dealValueCents");
    if (
      requestedValueCents !== undefined &&
      (!Number.isInteger(requestedValueCents) || requestedValueCents < 0)
    ) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "dealValueCents must be a non-negative integer.",
          },
        },
        400,
      );
    }

    const nextDealValueCents = requestedValueCents ?? existing.dealValueCents;
    const requestedStatus = getStringField(body, "status");
    const nextStatus =
      requestedStatus ??
      (nextStage === "conflict_locked"
        ? "conflict_locked"
        : nextStage === "rejected"
          ? "rejected"
          : "active");

    const r26SyncSignature = signR26CrmSyncPayload({
      tenantId,
      dealKey: existing.dealKey,
      partnerId: existing.partnerId,
      dealValueCents: nextDealValueCents,
      signingSecret: runtime.signingSecret,
    });

    const existingPayload = asRecord(existing.payloadJson) ?? {};
    const payloadJson: Record<string, unknown> = {
      ...existingPayload,
      dealStage: nextStage,
      dealValueCents: nextDealValueCents,
      r26SyncSignature,
      metadata: asRecord(body.metadata) ?? existingPayload.metadata ?? {},
    };

    const auditChecksum = sha256Canonical({
      tenantId,
      dealKey: existing.dealKey,
      partnerId: existing.partnerId,
      prospectDomainHash: existing.prospectDomainHash,
      dealValueCents: nextDealValueCents,
      dealStage: nextStage,
      ownerLockExpiresAt: existing.ownerLockExpiresAt.toISOString(),
      r26SyncSignature,
    });

    let updated;
    try {
      updated = await runtime.repos.f48DealReg.updateOptimistic({
        tenantId,
        id,
        expectedVersion,
        data: {
          dealStage: nextStage,
          dealValueCents: nextDealValueCents,
          status: nextStatus,
          payloadJson,
          auditChecksum,
          updatedBy: actorId,
        },
      });
    } catch (err) {
      if (err instanceof OptimisticLockConflictError) {
        return jsonResponse(
          { error: { code: "OPTIMISTIC_LOCK_CONFLICT", message: err.message } },
          409,
        );
      }
      if (err instanceof EntityNotFoundError) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: err.message } },
          404,
        );
      }
      throw err;
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: updated.id,
      actorId,
      action: `deal_updated_${nextStage}`,
      amountCents: nextDealValueCents,
      payload: {
        dealKey: updated.dealKey,
        partnerId: updated.partnerId,
        previousStage: existing.dealStage,
        dealStage: nextStage,
        r26SyncSignature,
      },
    });

    const cloudEvent = createCloudEvent10({
      type: `com.bitlishortener.r29.f48.deal.${nextStage}`,
      source: "/api/r29/partner-deal-reg",
      subject: updated.id,
      tenantId,
      data: {
        dealId: updated.id,
        dealKey: updated.dealKey,
        partnerId: updated.partnerId,
        dealStage: nextStage,
        dealValueCents: nextDealValueCents,
        r26SyncSignature,
      },
      signingSecret: runtime.signingSecret,
    });

    return jsonResponse(
      {
        feature: FEATURE_CODE,
        item: updated,
        r26SyncSignature,
        cloudEvent,
      },
      200,
    );
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch10TenantId(req);
    const auth = await authorizeBatch10Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { actorId, tenantId } = auth.principal;
    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();

    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Query parameter id is required.",
          },
        },
        400,
      );
    }

    const deleted = await runtime.repos.f48DealReg.deleteById(tenantId, id);
    if (!deleted) {
      return jsonResponse(
        {
          error: { code: "NOT_FOUND", message: "Deal registration not found." },
        },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId,
      action: "deal_deleted",
      amountCents: 0,
      payload: { id },
    });

    return jsonResponse({ feature: FEATURE_CODE, deleted: true, id }, 200);
  }

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF48Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
