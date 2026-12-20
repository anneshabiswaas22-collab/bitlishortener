import { z } from "zod";
import {
  authorizeBatch13Request,
  extractBatch13TenantId,
  getR29Batch13Runtime,
  type R29Batch13Runtime,
} from "@/lib/r29/batch13/composition-root";
import {
  buildVersionedAssetKitManifest,
  validateAssetUrls,
  type PartnerAssetItem,
} from "@/lib/r29/partner-asset-kit/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const FEATURE_CODE = "R29-F64";

const partnerAssetChannelSchema = z.enum([
  "linkedin",
  "x",
  "youtube",
  "email",
  "brand_logo",
]);

const partnerAssetItemSchema = z.object({
  id: z.string().trim().min(1).max(128),
  channel: partnerAssetChannelSchema,
  title: z.string().trim().min(1).max(200),
  url: z.string().trim().min(1).max(2048),
});

const createKitSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  kitKey: z.string().trim().min(1).max(128),
  kitVersion: z.string().trim().min(1).max(64),
  status: z.enum(["draft", "published", "archived"]).optional(),
  assets: z.array(partnerAssetItemSchema).min(1).max(200),
});

const patchKitSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  kitKey: z.string().trim().min(1).max(128).optional(),
  kitVersion: z.string().trim().min(1).max(64).optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
  assets: z.array(partnerAssetItemSchema).min(1).max(200).optional(),
});

const deleteKitSchema = z.object({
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

function readAssetsFromPayload(payloadJson: unknown): PartnerAssetItem[] {
  if (
    payloadJson &&
    typeof payloadJson === "object" &&
    "assets" in payloadJson &&
    Array.isArray((payloadJson as { assets: unknown }).assets)
  ) {
    const parsed = z
      .array(partnerAssetItemSchema)
      .safeParse((payloadJson as { assets: unknown }).assets);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return [];
}

function readIdempotencyKey(req: Request, bodyKey?: string): string | null {
  const fromHeader =
    req.headers.get("x-idempotency-key") ?? req.headers.get("idempotency-key");
  const resolved = (fromHeader ?? bodyKey ?? "").trim();
  return resolved.length > 0 ? resolved : null;
}

export function createF64Handlers(
  runtimeProvider: () => R29Batch13Runtime = () => getR29Batch13Runtime(),
) {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const requestedTenantId = extractBatch13TenantId(req);

    const auth = await authorizeBatch13Request({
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
      const item = await runtime.repos.f64AssetKit.findById(tenantId, id);
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Partner asset kit not found.",
            },
          },
          404,
        );
      }
      const assets = readAssetsFromPayload(item.payloadJson);
      const manifest = buildVersionedAssetKitManifest({
        kitKey: item.kitKey,
        kitVersion: item.kitVersion,
        assets,
      });
      return jsonResponse({ feature: FEATURE_CODE, item, manifest }, 200);
    }

    const items = await runtime.repos.f64AssetKit.listByTenant(tenantId);
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = createKitSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid partner asset kit payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch13TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch13Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const urlCheck = validateAssetUrls(parsed.data.assets);
    if (!urlCheck.valid) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_ASSET_URL",
            message: "All partner asset URLs must use https://.",
            invalidUrls: urlCheck.invalidUrls,
          },
        },
        422,
      );
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const idempKey = readIdempotencyKey(req, parsed.data.idempotencyKey);
    const requestHash = sha256Canonical({
      kitKey: parsed.data.kitKey,
      kitVersion: parsed.data.kitVersion,
      status: parsed.data.status ?? "draft",
      assets: parsed.data.assets,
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

    const manifest = buildVersionedAssetKitManifest({
      kitKey: parsed.data.kitKey,
      kitVersion: parsed.data.kitVersion,
      assets: parsed.data.assets,
    });
    const status = parsed.data.status ?? "draft";
    const payloadJson = { assets: parsed.data.assets, manifest };
    const auditChecksum = sha256Canonical({
      tenantId,
      featureCode: FEATURE_CODE,
      kitKey: parsed.data.kitKey,
      kitVersion: parsed.data.kitVersion,
      bundleSha256: manifest.bundleSha256,
      status,
    });

    const created = await runtime.repos.f64AssetKit.create({
      tenantId,
      idempotencyKey: idempKey,
      kitKey: parsed.data.kitKey,
      kitVersion: parsed.data.kitVersion,
      assetCount: manifest.assetCount,
      bundleSha256: manifest.bundleSha256,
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
        kitKey: created.kitKey,
        kitVersion: created.kitVersion,
        assetCount: manifest.assetCount,
        bundleSha256: manifest.bundleSha256,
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

    const parsed = patchKitSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid partner asset kit update payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch13TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch13Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    if (parsed.data.assets) {
      const urlCheck = validateAssetUrls(parsed.data.assets);
      if (!urlCheck.valid) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_ASSET_URL",
              message: "All partner asset URLs must use https://.",
              invalidUrls: urlCheck.invalidUrls,
            },
          },
          422,
        );
      }
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const existing = await runtime.repos.f64AssetKit.findById(
      tenantId,
      parsed.data.id,
    );
    if (!existing) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Partner asset kit not found.",
          },
        },
        404,
      );
    }

    const nextKitKey = parsed.data.kitKey ?? existing.kitKey;
    const nextKitVersion = parsed.data.kitVersion ?? existing.kitVersion;
    const nextStatus = parsed.data.status ?? existing.status;
    const nextAssets =
      parsed.data.assets ?? readAssetsFromPayload(existing.payloadJson);

    const manifest = buildVersionedAssetKitManifest({
      kitKey: nextKitKey,
      kitVersion: nextKitVersion,
      assets: nextAssets,
    });
    const payloadJson = { assets: nextAssets, manifest };
    const auditChecksum = sha256Canonical({
      tenantId,
      featureCode: FEATURE_CODE,
      kitKey: nextKitKey,
      kitVersion: nextKitVersion,
      bundleSha256: manifest.bundleSha256,
      status: nextStatus,
    });

    try {
      const updated = await runtime.repos.f64AssetKit.updateOptimistic({
        tenantId,
        id: parsed.data.id,
        expectedVersion: parsed.data.expectedVersion,
        data: {
          kitKey: nextKitKey,
          kitVersion: nextKitVersion,
          assetCount: manifest.assetCount,
          bundleSha256: manifest.bundleSha256,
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
          kitKey: updated.kitKey,
          kitVersion: updated.kitVersion,
          assetCount: manifest.assetCount,
          bundleSha256: manifest.bundleSha256,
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

    const parsed = deleteKitSchema.safeParse(rawCandidate);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid partner asset kit delete request.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch13TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch13Request({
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
    const deleted = await runtime.repos.f64AssetKit.deleteById(
      tenantId,
      parsed.data.id,
    );
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Partner asset kit not found.",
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

const defaultHandlers = createF64Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
