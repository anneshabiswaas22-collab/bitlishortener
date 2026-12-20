import {
  authorizeBatch12Request,
  extractBatch12TenantId,
  getR29Batch12Runtime,
  type R29Batch12Runtime,
} from "@/lib/r29/batch12/composition-root";
import {
  dedupeAndAggregateBiEvents,
  type BiClickEventInput,
} from "@/lib/r29/bi-attribution-sync/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  createCloudEvent10,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

const FEATURE_CODE = "R29-F60" as const;
const EVENT_SOURCE = "/api/r29/bi-attribution-sync" as const;

interface JsonRecord {
  [key: string]: unknown;
}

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

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseBiClickEvents(
  raw: unknown,
): { ok: true; events: BiClickEventInput[] } | { ok: false; message: string } {
  if (raw === undefined) {
    return { ok: true, events: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, message: "events must be an array." };
  }
  const events: BiClickEventInput[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!isRecord(item)) {
      return { ok: false, message: `events[${i}] must be an object.` };
    }
    const clickId = parseOptionalString(item.clickId);
    const rawSessionId = parseOptionalString(item.rawSessionId);
    const utmSource =
      typeof item.utmSource === "string" ? item.utmSource.trim() : "";
    const utmCampaign =
      typeof item.utmCampaign === "string" ? item.utmCampaign.trim() : "";
    const revenueCents =
      typeof item.revenueCents === "number" &&
      Number.isFinite(item.revenueCents)
        ? item.revenueCents
        : Number.NaN;
    const cacCents =
      typeof item.cacCents === "number" && Number.isFinite(item.cacCents)
        ? item.cacCents
        : Number.NaN;

    if (!clickId || !rawSessionId) {
      return {
        ok: false,
        message: `events[${i}] must include non-empty clickId and rawSessionId.`,
      };
    }
    if (Number.isNaN(revenueCents) || Number.isNaN(cacCents)) {
      return {
        ok: false,
        message: `events[${i}] must include finite numeric revenueCents and cacCents.`,
      };
    }

    events.push({
      clickId,
      rawSessionId,
      utmSource,
      utmCampaign,
      revenueCents,
      cacCents,
    });
  }
  return { ok: true, events };
}

function extractIdempotencyKey(req: Request, body: JsonRecord): string {
  const fromHeader =
    req.headers.get("x-idempotency-key") ||
    req.headers.get("idempotency-key") ||
    "";
  const fromBody =
    typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
  return (fromHeader || fromBody).trim();
}

export function createF60Handlers(
  runtimeProvider: () => R29Batch12Runtime = () => getR29Batch12Runtime(),
) {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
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

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();

    if (id) {
      const item = await runtime.repos.f60BiSync.findById(
        auth.principal.tenantId,
        id,
      );
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "BI attribution sync record not found.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item }, 200);
    }

    const rawLimit = Number(url.searchParams.get("limit") || "50");
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(200, Math.floor(rawLimit)))
      : 50;
    const items = await runtime.repos.f60BiSync.listByTenant(
      auth.principal.tenantId,
      limit,
    );
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    let parsedBody: unknown;
    try {
      parsedBody = await req.json();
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
    if (!isRecord(parsedBody)) {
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
      parseOptionalString(parsedBody.tenantId) ??
      parseOptionalString(parsedBody.workspaceId);
    const requestedTenantId = extractBatch12TenantId(req, bodyTenantId);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const parsedEvents = parseBiClickEvents(parsedBody.events);
    if (!parsedEvents.ok) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsedEvents.message,
          },
        },
        400,
      );
    }

    const destination =
      parseOptionalString(parsedBody.destination) ?? "posthog+sql";
    const status = parseOptionalString(parsedBody.status) ?? "synced";
    const syncKey =
      parseOptionalString(parsedBody.syncKey) ??
      `f60-${sha256Canonical({
        tenantId: auth.principal.tenantId,
        destination,
        clickIds: parsedEvents.events.map((e) => e.clickId),
      }).slice(0, 12)}`;

    const idempKey = extractIdempotencyKey(req, parsedBody);
    const requestHash = sha256Canonical({
      syncKey,
      destination,
      status,
      events: parsedEvents.events,
    });

    if (idempKey) {
      const existing = await runtime.repos.idempotency.find(
        auth.principal.tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return jsonResponse(
            {
              error: {
                code: "IDEMPOTENCY_CONFLICT",
                message:
                  "Idempotency key was already used with a different payload.",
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

    const syncSummary = dedupeAndAggregateBiEvents({
      tenantId: auth.principal.tenantId,
      events: parsedEvents.events,
    });

    const auditChecksum = sha256Canonical({
      tenantId: auth.principal.tenantId,
      syncKey,
      destination,
      status,
      syncSummary,
    });

    const created = await runtime.repos.f60BiSync.create({
      tenantId: auth.principal.tenantId,
      idempotencyKey: idempKey || null,
      syncKey,
      destination,
      dedupedEvents: syncSummary.dedupedCount,
      ltvCacRatio: syncSummary.ltvCacRatio,
      status,
      payloadJson: {
        syncKey,
        destination,
        syncSummary,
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
      action: "CREATE_BI_ATTRIBUTION_SYNC",
      amountCents: 0,
      payload: {
        syncKey,
        destination,
        dedupedCount: syncSummary.dedupedCount,
        duplicatesDropped: syncSummary.duplicatesDropped,
        totalRevenueCents: syncSummary.totalRevenueCents,
        totalCacCents: syncSummary.totalCacCents,
        ltvCacRatio: syncSummary.ltvCacRatio,
        auditChecksum,
      },
    });

    const cloudEvent = createCloudEvent10({
      type: "com.bitlishortener.r29.f60.bi_attribution_sync.completed",
      source: EVENT_SOURCE,
      subject: created.id,
      tenantId: auth.principal.tenantId,
      signingSecret: runtime.signingSecret,
      data: {
        feature: FEATURE_CODE,
        syncId: created.id,
        syncKey,
        destination,
        dedupedCount: syncSummary.dedupedCount,
        duplicatesDropped: syncSummary.duplicatesDropped,
        totalRevenueCents: syncSummary.totalRevenueCents,
        totalCacCents: syncSummary.totalCacCents,
        ltvCacRatio: syncSummary.ltvCacRatio,
      },
    });

    const responseBody = {
      feature: FEATURE_CODE,
      item: created,
      syncSummary,
      cloudEvent,
    };

    if (idempKey) {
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
    const runtime = runtimeProvider();
    let parsedBody: unknown;
    try {
      parsedBody = await req.json();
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
    if (!isRecord(parsedBody)) {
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
      parseOptionalString(parsedBody.tenantId) ??
      parseOptionalString(parsedBody.workspaceId);
    const requestedTenantId = extractBatch12TenantId(req, bodyTenantId);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const id = parseOptionalString(parsedBody.id);
    const expectedVersion = parsedBody.expectedVersion;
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
            message:
              "id (non-empty string) and expectedVersion (integer >= 1) are required.",
          },
        },
        400,
      );
    }

    const updateData: Record<string, unknown> = {
      updatedBy: auth.principal.actorId,
    };

    const nextStatus = parseOptionalString(parsedBody.status);
    if (nextStatus) {
      updateData.status = nextStatus;
    }
    const nextDestination = parseOptionalString(parsedBody.destination);
    if (nextDestination) {
      updateData.destination = nextDestination;
    }
    const nextSyncKey = parseOptionalString(parsedBody.syncKey);
    if (nextSyncKey) {
      updateData.syncKey = nextSyncKey;
    }

    let syncSummary: ReturnType<typeof dedupeAndAggregateBiEvents> | undefined;
    if (parsedBody.events !== undefined) {
      const parsedEvents = parseBiClickEvents(parsedBody.events);
      if (!parsedEvents.ok) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: parsedEvents.message,
            },
          },
          400,
        );
      }
      syncSummary = dedupeAndAggregateBiEvents({
        tenantId: auth.principal.tenantId,
        events: parsedEvents.events,
      });
      updateData.dedupedEvents = syncSummary.dedupedCount;
      updateData.ltvCacRatio = syncSummary.ltvCacRatio;
      updateData.payloadJson = {
        syncSummary,
        ...(nextDestination ? { destination: nextDestination } : {}),
        ...(nextSyncKey ? { syncKey: nextSyncKey } : {}),
      };
      updateData.auditChecksum = sha256Canonical({
        tenantId: auth.principal.tenantId,
        id,
        expectedVersion,
        syncSummary,
      });
    }

    let updated;
    try {
      updated = await runtime.repos.f60BiSync.updateOptimistic({
        tenantId: auth.principal.tenantId,
        id,
        expectedVersion,
        data: updateData,
      });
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

    await runtime.repos.auditLedger.append({
      tenantId: auth.principal.tenantId,
      featureCode: FEATURE_CODE,
      entityId: updated.id,
      actorId: auth.principal.actorId,
      action: "UPDATE_BI_ATTRIBUTION_SYNC",
      amountCents: 0,
      payload: {
        expectedVersion,
        newVersion: updated.version,
        status: updated.status,
        destination: updated.destination,
        dedupedEvents: updated.dedupedEvents,
        ltvCacRatio: updated.ltvCacRatio,
      },
    });

    const cloudEvent = createCloudEvent10({
      type: "com.bitlishortener.r29.f60.bi_attribution_sync.updated",
      source: EVENT_SOURCE,
      subject: updated.id,
      tenantId: auth.principal.tenantId,
      signingSecret: runtime.signingSecret,
      data: {
        feature: FEATURE_CODE,
        syncId: updated.id,
        version: updated.version,
        status: updated.status,
        destination: updated.destination,
        dedupedEvents: updated.dedupedEvents,
        ltvCacRatio: updated.ltvCacRatio,
      },
    });

    return jsonResponse(
      {
        feature: FEATURE_CODE,
        item: updated,
        ...(syncSummary ? { syncSummary } : {}),
        cloudEvent,
      },
      200,
    );
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch12TenantId(req);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();
    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "id query parameter is required.",
          },
        },
        400,
      );
    }

    const deleted = await runtime.repos.f60BiSync.deleteById(
      auth.principal.tenantId,
      id,
    );
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "BI attribution sync record not found.",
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
      action: "DELETE_BI_ATTRIBUTION_SYNC",
      amountCents: 0,
      payload: { deleted: true },
    });

    const cloudEvent = createCloudEvent10({
      type: "com.bitlishortener.r29.f60.bi_attribution_sync.deleted",
      source: EVENT_SOURCE,
      subject: id,
      tenantId: auth.principal.tenantId,
      signingSecret: runtime.signingSecret,
      data: {
        feature: FEATURE_CODE,
        syncId: id,
        deleted: true,
      },
    });

    return jsonResponse(
      { feature: FEATURE_CODE, deleted: true, id, cloudEvent },
      200,
    );
  }

  return { GET, POST, PATCH, DELETE };
}

export const { GET, POST, PATCH, DELETE } = createF60Handlers();
