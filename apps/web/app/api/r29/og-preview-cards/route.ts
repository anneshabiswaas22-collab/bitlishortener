import { z } from "zod";
import {
  authorizeBatch14Request,
  extractBatch14TenantId,
  getR29Batch14Runtime,
  type R29Batch14Runtime,
} from "@/lib/r29/batch14/composition-root";
import {
  buildOgPreviewManifest,
  isValidHttpsCdnUrl,
  sanitizeOgMetaText,
} from "@/lib/r29/og-preview-cards/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const FEATURE_CODE = "R29-F69";

const createCardSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  cardKey: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(300),
  description: z.string().max(1000).optional(),
  ogVersion: z.number().int().positive().optional(),
  cdnBaseUrl: z.string().trim().min(1).max(2048),
  status: z.enum(["draft", "published", "archived"]).optional(),
});

const patchCardSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  cardKey: z.string().trim().min(1).max(128).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().max(1000).optional(),
  ogVersion: z.number().int().positive().optional(),
  cdnBaseUrl: z.string().trim().min(1).max(2048).optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
});

const deleteCardSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data: unknown = await req.json();
    return { ok: true, data };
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
}

function readIdempotencyKey(req: Request, bodyKey?: string): string | null {
  const fromHeader =
    req.headers.get("x-idempotency-key") ?? req.headers.get("idempotency-key");
  const resolved = (fromHeader ?? bodyKey ?? "").trim();
  return resolved.length > 0 ? resolved : null;
}

function readStringField(payloadJson: unknown, key: string): string | null {
  if (
    payloadJson &&
    typeof payloadJson === "object" &&
    key in payloadJson &&
    typeof (payloadJson as Record<string, unknown>)[key] === "string"
  ) {
    return (payloadJson as Record<string, string>)[key];
  }
  return null;
}

function stripVersionQuery(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete("v");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function createF69Handlers(
  runtimeProvider: () => R29Batch14Runtime = () => getR29Batch14Runtime(),
) {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const requestedTenantId = extractBatch14TenantId(req);

    const auth = await authorizeBatch14Request({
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
      const item = await runtime.repos.f69OgPreviewCards.findById(tenantId, id);
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "OpenGraph preview card not found.",
            },
          },
          404,
        );
      }
      const description =
        readStringField(item.payloadJson, "description") ?? "";
      const cdnBaseUrl =
        readStringField(item.payloadJson, "cdnBaseUrl") ??
        stripVersionQuery(item.cdnUrl);
      const manifest = buildOgPreviewManifest({
        cardKey: item.cardKey,
        title: item.title,
        description,
        ogVersion: item.ogVersion,
        cdnBaseUrl,
      });
      return jsonResponse({ feature: FEATURE_CODE, item, manifest }, 200);
    }

    const items = await runtime.repos.f69OgPreviewCards.listByTenant(tenantId);
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = createCardSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid OpenGraph preview card payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch14TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch14Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    if (!isValidHttpsCdnUrl(parsed.data.cdnBaseUrl)) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_CDN_URL",
            message: "cdnBaseUrl must use https:// with a valid hostname.",
          },
        },
        422,
      );
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const ogVersion = parsed.data.ogVersion ?? 1;
    const status = parsed.data.status ?? "draft";
    const sanitizedTitle = sanitizeOgMetaText(parsed.data.title);
    const sanitizedDescription = sanitizeOgMetaText(
      parsed.data.description ?? "",
    );
    const idempKey = readIdempotencyKey(req, parsed.data.idempotencyKey);

    const requestHash = sha256Canonical({
      cardKey: parsed.data.cardKey,
      title: sanitizedTitle,
      description: sanitizedDescription,
      ogVersion,
      cdnBaseUrl: parsed.data.cdnBaseUrl,
      status,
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
                code: "IDEMPOTENCY_KEY_REUSED",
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

    const manifest = buildOgPreviewManifest({
      cardKey: parsed.data.cardKey,
      title: sanitizedTitle,
      description: sanitizedDescription,
      ogVersion,
      cdnBaseUrl: parsed.data.cdnBaseUrl,
    });

    const payloadJson = {
      description: sanitizedDescription,
      cdnBaseUrl: parsed.data.cdnBaseUrl,
      manifest,
    };

    const auditChecksum = sha256Canonical({
      tenantId,
      featureCode: FEATURE_CODE,
      cardKey: parsed.data.cardKey,
      ogVersion: manifest.ogVersion,
      cdnUrl: manifest.cdnUrl,
      digestSha256: manifest.digestSha256,
      status,
    });

    const created = await runtime.repos.f69OgPreviewCards.create({
      tenantId,
      idempotencyKey: idempKey,
      cardKey: parsed.data.cardKey,
      title: sanitizedTitle,
      ogVersion: manifest.ogVersion,
      cdnUrl: manifest.cdnUrl,
      digestSha256: manifest.digestSha256,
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
      action: "create",
      amountCents: 0,
      payload: {
        cardKey: created.cardKey,
        ogVersion: created.ogVersion,
        cdnUrl: created.cdnUrl,
        digestSha256: created.digestSha256,
      },
    });

    const responseJson = { feature: FEATURE_CODE, item: created, manifest };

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
    const runtime = runtimeProvider();
    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = patchCardSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid OpenGraph preview card update payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch14TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch14Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    if (
      parsed.data.cdnBaseUrl !== undefined &&
      !isValidHttpsCdnUrl(parsed.data.cdnBaseUrl)
    ) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_CDN_URL",
            message: "cdnBaseUrl must use https:// with a valid hostname.",
          },
        },
        422,
      );
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const existing = await runtime.repos.f69OgPreviewCards.findById(
      tenantId,
      parsed.data.id,
    );
    if (!existing) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "OpenGraph preview card not found.",
          },
        },
        404,
      );
    }

    const nextCardKey = parsed.data.cardKey ?? existing.cardKey;
    const nextTitle = sanitizeOgMetaText(parsed.data.title ?? existing.title);
    const nextDescription = sanitizeOgMetaText(
      parsed.data.description ??
        readStringField(existing.payloadJson, "description") ??
        "",
    );
    const nextOgVersion = parsed.data.ogVersion ?? existing.ogVersion;
    const nextCdnBaseUrl =
      parsed.data.cdnBaseUrl ??
      readStringField(existing.payloadJson, "cdnBaseUrl") ??
      stripVersionQuery(existing.cdnUrl);
    const nextStatus = parsed.data.status ?? existing.status;

    const manifest = buildOgPreviewManifest({
      cardKey: nextCardKey,
      title: nextTitle,
      description: nextDescription,
      ogVersion: nextOgVersion,
      cdnBaseUrl: nextCdnBaseUrl,
    });

    const payloadJson = {
      description: nextDescription,
      cdnBaseUrl: nextCdnBaseUrl,
      manifest,
    };

    const auditChecksum = sha256Canonical({
      tenantId,
      featureCode: FEATURE_CODE,
      cardKey: nextCardKey,
      ogVersion: manifest.ogVersion,
      cdnUrl: manifest.cdnUrl,
      digestSha256: manifest.digestSha256,
      status: nextStatus,
    });

    try {
      const updated = await runtime.repos.f69OgPreviewCards.updateOptimistic({
        tenantId,
        id: parsed.data.id,
        expectedVersion: parsed.data.expectedVersion,
        data: {
          cardKey: nextCardKey,
          title: nextTitle,
          ogVersion: manifest.ogVersion,
          cdnUrl: manifest.cdnUrl,
          digestSha256: manifest.digestSha256,
          status: nextStatus,
          payloadJson,
          auditChecksum,
          updatedBy: actorId,
        },
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "update",
        amountCents: 0,
        payload: {
          cardKey: updated.cardKey,
          ogVersion: updated.ogVersion,
          cdnUrl: updated.cdnUrl,
          digestSha256: updated.digestSha256,
          version: updated.version,
        },
      });

      return jsonResponse(
        { feature: FEATURE_CODE, item: updated, manifest },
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
    const bodyResult = await readJsonBody(req);
    const rawCandidate = bodyResult.ok
      ? bodyResult.data
      : {
          id: url.searchParams.get("id") ?? undefined,
          workspaceId: url.searchParams.get("workspaceId") ?? undefined,
          tenantId: url.searchParams.get("tenantId") ?? undefined,
        };

    const parsed = deleteCardSchema.safeParse(rawCandidate);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid OpenGraph preview card delete request.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch14TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch14Request({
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
    const deleted = await runtime.repos.f69OgPreviewCards.deleteById(
      tenantId,
      parsed.data.id,
    );
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "OpenGraph preview card not found.",
          },
        },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: parsed.data.id,
      actorId,
      action: "delete",
      amountCents: 0,
      payload: { id: parsed.data.id, deleted: true },
    });

    return jsonResponse(
      { feature: FEATURE_CODE, id: parsed.data.id, deleted: true },
      200,
    );
  }

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF69Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
