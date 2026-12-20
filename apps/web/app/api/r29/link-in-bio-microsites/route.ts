import { createHash } from "node:crypto";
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
  buildMicrositeSnapshot,
  scanMicrositeBlocks,
  type BioLinkBlock,
  type MicrositeSafetyReport,
  type MicrositeSnapshot,
} from "@/lib/r29/link-in-bio-microsites/service";

const FEATURE_CODE = "R29-F55";

interface JsonBodyRecord {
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

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isRecord(value: unknown): value is JsonBodyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(
  record: JsonBodyRecord,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function readIdempotencyKey(
  req: Request,
  body?: JsonBodyRecord,
): string | null {
  const headerKey =
    req.headers.get("idempotency-key") ?? req.headers.get("x-idempotency-key");
  const raw =
    headerKey ??
    (body ? readOptionalString(body, "idempotencyKey") : undefined);
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function parseBioBlocks(raw: unknown): BioLinkBlock[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const blocks: BioLinkBlock[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      return null;
    }
    const label = entry.label;
    const url = entry.url;
    const priority = entry.priority;
    if (typeof label !== "string" || typeof url !== "string") {
      return null;
    }
    if (
      priority !== undefined &&
      (typeof priority !== "number" || !Number.isFinite(priority))
    ) {
      return null;
    }
    blocks.push(
      priority === undefined ? { label, url } : { label, url, priority },
    );
  }
  return blocks;
}

function extractStoredBlocks(payloadJson: unknown): BioLinkBlock[] {
  if (!isRecord(payloadJson)) {
    return [];
  }
  return parseBioBlocks(payloadJson.blocks) ?? [];
}

async function parseJsonBody(
  req: Request,
): Promise<
  { ok: true; data: JsonBodyRecord } | { ok: false; response: Response }
> {
  try {
    const parsed: unknown = await req.json();
    if (!isRecord(parsed)) {
      return {
        ok: false,
        response: jsonResponse(
          {
            error: {
              code: "INVALID_JSON_BODY",
              message: "Request body must be a JSON object.",
            },
          },
          400,
        ),
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON_BODY",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    };
  }
}

export interface F55RouteHandlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF55Handlers(
  runtimeProvider: () => R29Batch11Runtime = () => getR29Batch11Runtime(),
): F55RouteHandlers {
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
    const id = url.searchParams.get("id")?.trim();
    if (id) {
      const item = await runtime.repos.f55LinkInBio.findById(
        auth.principal.tenantId,
        id,
      );
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Microsite record not found in tenant scope.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item }, 200);
    }

    const rawLimit = Number(url.searchParams.get("limit") ?? "50");
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.trunc(rawLimit), 200)
        : 50;

    const items = await runtime.repos.f55LinkInBio.listByTenant(
      auth.principal.tenantId,
      limit,
    );
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  }

  async function POST(req: Request): Promise<Response> {
    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const body = parsedBody.data;
    const runtime = runtimeProvider();
    const bodyTenantId =
      readOptionalString(body, "tenantId") ??
      readOptionalString(body, "workspaceId");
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

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const idempKey = readIdempotencyKey(req, body);
    const requestHash = sha256Hex(JSON.stringify(body));

    if (idempKey) {
      const replay = await runtime.repos.idempotency.find(
        tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (replay) {
        if (replay.requestHash !== requestHash) {
          return jsonResponse(
            {
              error: {
                code: "IDEMPOTENCY_KEY_REUSE",
                message:
                  "Idempotency key was already used with a different payload.",
              },
            },
            409,
          );
        }
        return jsonResponse(replay.responseJson, replay.responseCode, {
          "X-Idempotent-Replay": "true",
        });
      }
    }

    const micrositeSlug =
      readOptionalString(body, "micrositeSlug")?.trim() ?? "";
    const cnameHost = readOptionalString(body, "cnameHost")?.trim() ?? "";
    const themeTokenId =
      readOptionalString(body, "themeTokenId")?.trim() ?? "default";
    const status = readOptionalString(body, "status")?.trim() ?? "ACTIVE";
    const blocks = body.blocks === undefined ? [] : parseBioBlocks(body.blocks);

    if (!micrositeSlug || !cnameHost || blocks === null) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message:
              "micrositeSlug, cnameHost, and valid blocks array are required.",
          },
        },
        400,
      );
    }

    const safetyReport: MicrositeSafetyReport = scanMicrositeBlocks(blocks);
    if (!safetyReport.safe) {
      return jsonResponse(
        {
          error: {
            code: "UNSAFE_BIO_URL_BLOCKED",
            message:
              "One or more bio block URLs failed phishing/safety validation.",
            flaggedUrls: safetyReport.flaggedUrls,
          },
          safetyReport,
        },
        422,
      );
    }

    const snapshot: MicrositeSnapshot = buildMicrositeSnapshot({
      micrositeSlug,
      cnameHost,
      themeTokenId,
      blocks,
    });

    const created = await runtime.repos.f55LinkInBio.create({
      tenantId,
      idempotencyKey: idempKey,
      micrositeSlug,
      cnameHost,
      themeTokenId,
      safetyVerified: true,
      status,
      payloadJson: { blocks, snapshot, safetyReport },
      auditChecksum: snapshot.ssrSnapshotSha256,
      version: 1,
      createdBy: actorId,
      updatedBy: actorId,
    });

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId,
      action: "CREATE",
      amountCents: 0,
      payload: {
        micrositeSlug,
        cnameHost,
        themeTokenId,
        snapshot,
      },
    });

    const responseJson = {
      feature: FEATURE_CODE,
      item: created,
      snapshot,
      safetyReport,
    };

    if (idempKey) {
      await runtime.repos.idempotency.save({
        tenantId,
        routeKey: FEATURE_CODE,
        idempKey,
        requestHash,
        responseCode: 201,
        responseJson,
      });
    }

    return jsonResponse(responseJson, 201);
  }

  async function PATCH(req: Request): Promise<Response> {
    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }
    const body = parsedBody.data;
    const runtime = runtimeProvider();
    const bodyTenantId =
      readOptionalString(body, "tenantId") ??
      readOptionalString(body, "workspaceId");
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

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const id = readOptionalString(body, "id")?.trim() ?? "";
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

    const existing = await runtime.repos.f55LinkInBio.findById(tenantId, id);
    if (!existing) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Microsite record not found in tenant scope.",
          },
        },
        404,
      );
    }

    let nextBlocks: BioLinkBlock[];
    if (body.blocks === undefined) {
      nextBlocks = extractStoredBlocks(existing.payloadJson);
    } else {
      const parsedBlocks = parseBioBlocks(body.blocks);
      if (parsedBlocks === null) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "blocks must be a valid array of BioLinkBlock items.",
            },
          },
          400,
        );
      }
      nextBlocks = parsedBlocks;
    }

    const safetyReport = scanMicrositeBlocks(nextBlocks);
    if (!safetyReport.safe) {
      return jsonResponse(
        {
          error: {
            code: "UNSAFE_BIO_URL_BLOCKED",
            message:
              "One or more bio block URLs failed phishing/safety validation.",
            flaggedUrls: safetyReport.flaggedUrls,
          },
          safetyReport,
        },
        422,
      );
    }

    const nextSlug =
      readOptionalString(body, "micrositeSlug")?.trim() ||
      existing.micrositeSlug;
    const nextCnameHost =
      readOptionalString(body, "cnameHost")?.trim() || existing.cnameHost;
    const nextThemeTokenId =
      readOptionalString(body, "themeTokenId")?.trim() || existing.themeTokenId;
    const nextStatus =
      readOptionalString(body, "status")?.trim() || existing.status;

    const snapshot = buildMicrositeSnapshot({
      micrositeSlug: nextSlug,
      cnameHost: nextCnameHost,
      themeTokenId: nextThemeTokenId,
      blocks: nextBlocks,
    });

    try {
      const updated = await runtime.repos.f55LinkInBio.updateOptimistic({
        tenantId,
        id,
        expectedVersion,
        data: {
          micrositeSlug: nextSlug,
          cnameHost: nextCnameHost,
          themeTokenId: nextThemeTokenId,
          safetyVerified: true,
          status: nextStatus,
          payloadJson: { blocks: nextBlocks, snapshot, safetyReport },
          auditChecksum: snapshot.ssrSnapshotSha256,
          updatedBy: actorId,
        },
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "UPDATE",
        amountCents: 0,
        payload: {
          micrositeSlug: nextSlug,
          cnameHost: nextCnameHost,
          themeTokenId: nextThemeTokenId,
          snapshot,
          expectedVersion,
          nextVersion: updated.version,
        },
      });

      return jsonResponse(
        {
          feature: FEATURE_CODE,
          item: updated,
          snapshot,
          safetyReport,
        },
        200,
      );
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

    const id = url.searchParams.get("id")?.trim() ?? "";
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

    const tenantId = auth.principal.tenantId;
    const deleted = await runtime.repos.f55LinkInBio.deleteById(tenantId, id);
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Microsite record not found in tenant scope.",
          },
        },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId: auth.principal.actorId,
      action: "DELETE",
      amountCents: 0,
      payload: { id },
    });

    return jsonResponse({ feature: FEATURE_CODE, deleted: true, id }, 200);
  }

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF55Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
