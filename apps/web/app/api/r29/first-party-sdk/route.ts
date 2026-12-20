import { z } from "zod";
import {
  authorizeBatch9Request,
  extractBatch9TenantId,
  getR29Batch9Runtime,
  type R29Batch9Runtime,
} from "@/lib/r29/batch9/composition-root";
import {
  buildFirstPartyCnameHeader,
  resolveAttributionStrategy,
  signS2sAttributionToken,
  type ConsentMode,
} from "@/lib/r29/first-party-sdk/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  createCloudEvent10,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

const ROUTE_KEY = "r29.f42.first-party-sdk";
const FEATURE_CODE = "R29-F42";
const EVENT_SOURCE = "urn:bitlishortener:r29:first-party-sdk";

const consentModeSchema = z.enum([
  "gdpr_strict",
  "ccpa_opt_out",
  "essential_only",
]);

const hostnameSchema = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(
    /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/,
    "Invalid first-party CNAME hostname",
  );

const createSdkConfigSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  workspaceId: z.string().trim().min(1).optional(),
  sdkKey: z.string().trim().min(1).max(128),
  cnameHost: hostnameSchema,
  consentMode: consentModeSchema.default("gdpr_strict"),
  probabilisticFallback: z.boolean().default(true),
  cookieBlocked: z.boolean().optional().default(false),
  gdprConsentGranted: z.boolean().optional().default(false),
  sampleClickId: z.string().trim().min(1).max(128).optional(),
  status: z.enum(["active", "paused", "disabled"]).optional().default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const patchSdkConfigSchema = z.object({
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  tenantId: z.string().trim().min(1).optional(),
  workspaceId: z.string().trim().min(1).optional(),
  cnameHost: hostnameSchema.optional(),
  consentMode: consentModeSchema.optional(),
  probabilisticFallback: z.boolean().optional(),
  cookieBlocked: z.boolean().optional(),
  gdprConsentGranted: z.boolean().optional(),
  status: z.enum(["active", "paused", "disabled"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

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

function getIdempotencyKey(req: Request): string | null {
  const raw =
    req.headers.get("idempotency-key") || req.headers.get("Idempotency-Key");
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function createF42Handlers(
  runtimeProvider: () => R29Batch9Runtime = () => getR29Batch9Runtime(),
) {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch9TenantId(req);
    const auth = await authorizeBatch9Request({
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
    const limitParam = Number.parseInt(
      url.searchParams.get("limit") || "50",
      10,
    );
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 100)
      : 50;

    try {
      if (id) {
        const record = await runtime.repos.f42FirstPartySdk.findById(
          auth.principal.tenantId,
          id,
        );
        if (!record) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "SDK configuration not found.",
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            data: record,
            cnameHeader: buildFirstPartyCnameHeader(record.cnameHost),
          },
          200,
          {
            "X-First-Party-CNAME": buildFirstPartyCnameHeader(record.cnameHost),
          },
        );
      }

      const items = await runtime.repos.f42FirstPartySdk.listByTenant(
        auth.principal.tenantId,
        limit,
      );
      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse({ data: items, count: items.length }, 200);
    } catch (error) {
      runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
      const message =
        error instanceof Error ? error.message : "Failed to fetch SDK configs.";
      return jsonResponse({ error: { code: "INTERNAL_ERROR", message } }, 500);
    }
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

    const parsed = createSdkConfigSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid F42 SDK configuration payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch9TenantId(
      req,
      input.tenantId ?? input.workspaceId,
    );
    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const idempKey = getIdempotencyKey(req);
    const requestHash = sha256Canonical({
      tenantId: auth.principal.tenantId,
      body: input,
    });

    try {
      if (idempKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          auth.principal.tenantId,
          ROUTE_KEY,
          idempKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message:
                    "Idempotency-Key was already used with a different request payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            {
              "X-Idempotency-Replayed": "true",
            },
          );
        }
      }

      const strategy = resolveAttributionStrategy({
        cookieBlocked: input.cookieBlocked,
        gdprConsentGranted: input.gdprConsentGranted,
        consentMode: input.consentMode,
        probabilisticFallback: input.probabilisticFallback,
      });
      const cnameHeader = buildFirstPartyCnameHeader(input.cnameHost);
      const issuedAtEpochSec = Math.floor(Date.now() / 1000);
      const previewToken =
        input.sampleClickId && strategy.mode === "probabilistic_s2s_token"
          ? signS2sAttributionToken({
              tenantId: auth.principal.tenantId,
              clickId: input.sampleClickId,
              cnameHost: input.cnameHost,
              issuedAtEpochSec,
              signingSecret: runtime.signingSecret,
            })
          : null;

      const payloadJson = {
        strategy,
        cnameHeader,
        previewToken,
        cookieBlocked: input.cookieBlocked,
        gdprConsentGranted: input.gdprConsentGranted,
        metadata: input.metadata ?? {},
      };
      const auditChecksum = sha256Canonical({
        tenantId: auth.principal.tenantId,
        sdkKey: input.sdkKey,
        cnameHost: input.cnameHost.toLowerCase(),
        consentMode: input.consentMode,
        probabilisticFallback: input.probabilisticFallback,
        status: input.status,
        payloadJson,
      });

      const created = await runtime.repos.f42FirstPartySdk.create({
        tenantId: auth.principal.tenantId,
        idempotencyKey: idempKey,
        sdkKey: input.sdkKey,
        cnameHost: input.cnameHost.toLowerCase(),
        consentMode: input.consentMode,
        probabilisticFallback: input.probabilisticFallback,
        status: input.status,
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      const event = createCloudEvent10({
        type: "com.bitlishortener.r29.first_party_sdk.created",
        source: EVENT_SOURCE,
        subject: created.id,
        tenantId: auth.principal.tenantId,
        data: {
          id: created.id,
          sdkKey: created.sdkKey,
          cnameHost: created.cnameHost,
          consentMode: created.consentMode,
          strategyMode: strategy.mode,
          version: created.version,
        },
        signingSecret: runtime.signingSecret,
      });

      const auditEntry = await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: FEATURE_CODE,
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "create",
        payload: {
          sdkKey: created.sdkKey,
          cnameHost: created.cnameHost,
          consentMode: created.consentMode,
          strategy,
          cloudEventId: event.id,
        },
      });

      const responseBody = {
        data: created,
        strategy,
        cnameHeader,
        cloudEvent: event,
        auditEntryHash: auditEntry.entryHash,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId: auth.principal.tenantId,
          routeKey: ROUTE_KEY,
          idempKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse(responseBody, 201, {
        "X-First-Party-CNAME": cnameHeader,
      });
    } catch (error) {
      runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
      const message =
        error instanceof Error ? error.message : "Failed to create SDK config.";
      return jsonResponse({ error: { code: "INTERNAL_ERROR", message } }, 500);
    }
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

    const parsed = patchSdkConfigSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid F42 SDK update payload.",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch9TenantId(
      req,
      input.tenantId ?? input.workspaceId,
    );
    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    try {
      const existing = await runtime.repos.f42FirstPartySdk.findById(
        auth.principal.tenantId,
        input.id,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "SDK configuration not found.",
            },
          },
          404,
        );
      }

      const nextCnameHost = (
        input.cnameHost ?? existing.cnameHost
      ).toLowerCase();
      const nextConsentMode = (input.consentMode ??
        existing.consentMode) as ConsentMode;
      const nextProbabilisticFallback =
        input.probabilisticFallback ?? existing.probabilisticFallback;
      const nextStatus = input.status ?? existing.status;

      const prevPayload =
        existing.payloadJson && typeof existing.payloadJson === "object"
          ? (existing.payloadJson as Record<string, unknown>)
          : {};
      const nextCookieBlocked =
        input.cookieBlocked ??
        (typeof prevPayload.cookieBlocked === "boolean"
          ? prevPayload.cookieBlocked
          : false);
      const nextGdprConsentGranted =
        input.gdprConsentGranted ??
        (typeof prevPayload.gdprConsentGranted === "boolean"
          ? prevPayload.gdprConsentGranted
          : false);

      const strategy = resolveAttributionStrategy({
        cookieBlocked: nextCookieBlocked,
        gdprConsentGranted: nextGdprConsentGranted,
        consentMode: nextConsentMode,
        probabilisticFallback: nextProbabilisticFallback,
      });
      const cnameHeader = buildFirstPartyCnameHeader(nextCnameHost);

      const payloadJson = {
        ...prevPayload,
        strategy,
        cnameHeader,
        cookieBlocked: nextCookieBlocked,
        gdprConsentGranted: nextGdprConsentGranted,
        metadata: input.metadata ?? prevPayload.metadata ?? {},
      };
      const auditChecksum = sha256Canonical({
        tenantId: auth.principal.tenantId,
        id: input.id,
        cnameHost: nextCnameHost,
        consentMode: nextConsentMode,
        probabilisticFallback: nextProbabilisticFallback,
        status: nextStatus,
        payloadJson,
      });

      const updated = await runtime.repos.f42FirstPartySdk.updateOptimistic({
        tenantId: auth.principal.tenantId,
        id: input.id,
        expectedVersion: input.expectedVersion,
        data: {
          cnameHost: nextCnameHost,
          consentMode: nextConsentMode,
          probabilisticFallback: nextProbabilisticFallback,
          status: nextStatus,
          payloadJson,
          auditChecksum,
          updatedBy: auth.principal.actorId,
        },
      });

      const event = createCloudEvent10({
        type: "com.bitlishortener.r29.first_party_sdk.updated",
        source: EVENT_SOURCE,
        subject: updated.id,
        tenantId: auth.principal.tenantId,
        data: {
          id: updated.id,
          cnameHost: updated.cnameHost,
          consentMode: updated.consentMode,
          strategyMode: strategy.mode,
          version: updated.version,
        },
        signingSecret: runtime.signingSecret,
      });

      const auditEntry = await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: "update",
        payload: {
          expectedVersion: input.expectedVersion,
          newVersion: updated.version,
          strategy,
          cloudEventId: event.id,
        },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse(
        {
          data: updated,
          strategy,
          cnameHeader,
          cloudEvent: event,
          auditEntryHash: auditEntry.entryHash,
        },
        200,
        { "X-First-Party-CNAME": cnameHeader },
      );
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
      runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
      const message =
        error instanceof Error ? error.message : "Failed to update SDK config.";
      return jsonResponse({ error: { code: "INTERNAL_ERROR", message } }, 500);
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();
    const requestedTenantId = extractBatch9TenantId(req);

    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Query parameter 'id' is required.",
          },
        },
        400,
      );
    }

    try {
      const deleted = await runtime.repos.f42FirstPartySdk.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "SDK configuration not found.",
            },
          },
          404,
        );
      }

      const event = createCloudEvent10({
        type: "com.bitlishortener.r29.first_party_sdk.deleted",
        source: EVENT_SOURCE,
        subject: id,
        tenantId: auth.principal.tenantId,
        data: { id, deleted: true },
        signingSecret: runtime.signingSecret,
      });

      const auditEntry = await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: FEATURE_CODE,
        entityId: id,
        actorId: auth.principal.actorId,
        action: "delete",
        payload: { id, cloudEventId: event.id },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse(
        {
          deleted: true,
          id,
          cloudEvent: event,
          auditEntryHash: auditEntry.entryHash,
        },
        200,
      );
    } catch (error) {
      runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
      const message =
        error instanceof Error ? error.message : "Failed to delete SDK config.";
      return jsonResponse({ error: { code: "INTERNAL_ERROR", message } }, 500);
    }
  }

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF42Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
