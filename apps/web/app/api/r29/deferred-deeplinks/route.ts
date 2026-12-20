import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import { z } from "zod";
import {
  authorizeBatch9Request,
  extractBatch9TenantId,
  getR29Batch9Runtime,
  type R29Batch9Runtime,
} from "@/lib/r29/batch9/composition-root";
import {
  buildAndroidAssetLinks,
  buildAppleAppSiteAssociation,
  evaluateMobileDeepLinkResolution,
  signDeferredInstallToken,
} from "@/lib/r29/deferred-deeplinks/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const createDeepLinkSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  appKey: z.string().min(2).max(120),
  iosTeamId: z.string().min(4).max(32).default("TEAM123456"),
  iosBundleId: z.string().min(3).max(200),
  androidPackage: z.string().min(3).max(200),
  sha256CertFingerprints: z
    .array(z.string().min(16))
    .default(["AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"]),
  skadNetworkId: z.string().min(3).max(120),
  fallbackUrl: z.string().url(),
  deepLinkPath: z.string().min(1).default("/open"),
});

const patchDeepLinkSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF45Handlers(
  runtimeProvider: () => R29Batch9Runtime = () => getR29Batch9Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractBatch9TenantId(req);
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const rows = await runtime.repos.f45DeferredDeepLinks.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F45",
        tenantId: auth.principal.tenantId,
        items: rows,
      });
    },

    async POST(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = createDeepLinkSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid deferred deep-link payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(
        req,
        parsed.data.workspaceId,
      );
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempotencyKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F45",
          idempotencyKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message:
                    "Idempotency-Key already used with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(existing.responseJson, existing.responseCode);
        }
      }

      const aasa = buildAppleAppSiteAssociation({
        iosTeamId: parsed.data.iosTeamId,
        iosBundleId: parsed.data.iosBundleId,
        paths: [parsed.data.deepLinkPath, "/*"],
      });
      const assetLinks = buildAndroidAssetLinks({
        androidPackage: parsed.data.androidPackage,
        sha256CertFingerprints: parsed.data.sha256CertFingerprints,
      });
      const nowSec = Math.floor(Date.now() / 1000);
      const deferredInstallToken = signDeferredInstallToken(
        {
          tenantId,
          appKey: parsed.data.appKey,
          skadNetworkId: parsed.data.skadNetworkId,
          campaignId: "default",
          deepLinkPath: parsed.data.deepLinkPath,
          issuedAtEpochSec: nowSec,
          expiresAtEpochSec: nowSec + 86_400,
        },
        runtime.signingSecret,
      );
      const iosFallbackEval = evaluateMobileDeepLinkResolution({
        platform: "ios",
        clipboardAccessAllowed: false,
        appInstalled: false,
        fallbackUrl: parsed.data.fallbackUrl,
      });

      const payloadJson = {
        aasa,
        assetLinks,
        fallbackUrl: parsed.data.fallbackUrl,
        deepLinkPath: parsed.data.deepLinkPath,
        iosFallbackEval,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f45DeferredDeepLinks.create({
        tenantId,
        idempotencyKey,
        appKey: parsed.data.appKey,
        iosBundleId: parsed.data.iosBundleId,
        androidPackage: parsed.data.androidPackage,
        skadNetworkId: parsed.data.skadNetworkId,
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F45",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "deeplink.configured",
        amountCents: 0,
        payload: {
          appKey: created.appKey,
          iosBundleId: created.iosBundleId,
          androidPackage: created.androidPackage,
        },
      });

      const responseBody = {
        feature: "R29-F45",
        item: created,
        aasa,
        assetLinks,
        deferredInstallToken,
      };

      if (idempotencyKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F45",
          idempKey: idempotencyKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      return jsonResponse(responseBody, 201);
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = patchDeepLinkSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid deep-link patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(
        req,
        parsed.data.workspaceId,
      );
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f45DeferredDeepLinks.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            status: parsed.data.status,
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: err.message } },
            409,
          );
        }
        throw err;
      }

      return jsonResponse({ feature: "R29-F45", item: updated }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Missing query param id." } },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(req);
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f45DeferredDeepLinks.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Deferred deep-link config not found.",
            },
          },
          404,
        );
      }

      return jsonResponse({ feature: "R29-F45", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF45Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
