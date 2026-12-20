import { z } from "zod";
import {
  authorizeBatch9Request,
  extractBatch9TenantId,
  getR29Batch9Runtime,
  type R29Batch9Runtime,
} from "@/lib/r29/batch9/composition-root";
import type { F43ZeroGmvPartnerPortalRow } from "@/lib/r29/batch9/prisma-repositories";
import {
  calculateZeroGmvTaxSummary,
  computePartnerPortalChecksum,
  isValidKycTransition,
  signPartnerPortalSession,
  type FairUseTier,
  type KycStatus,
} from "@/lib/r29/partner-portal/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

export const dynamic = "force-dynamic";

const FEATURE_CODE = "R29_F43";
const ROUTE_KEY = "POST:/api/r29/partner-portal";

const kycStatusSchema = z.enum([
  "pending",
  "submitted",
  "verified",
  "rejected",
]);

const fairUseTierSchema = z.enum([
  "starter_25k",
  "growth_100k",
  "scale_1m",
  "enterprise_custom",
]);

const portalDomainSchema = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(
    /^(?!-)(?:[a-zA-Z0-9-]{1,63}\.)+[a-zA-Z]{2,63}$/,
    "Invalid portal domain hostname.",
  );

const createPortalSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  partnerSlug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(
      /^[a-z0-9-]+$/,
      "partnerSlug must be lowercase alphanumeric/hyphen.",
    ),
  portalDomain: portalDomainSchema,
  kycStatus: kycStatusSchema.default("pending"),
  fairUseTier: fairUseTierSchema.default("starter_25k"),
  gmvTaxBps: z.literal(0).default(0),
  monthlyGmvCents: z.number().int().min(0).max(100_000_000_000).default(0),
  flatPlanCents: z.number().int().min(0).max(100_000_000).default(9_900),
  monthlyClicks: z.number().int().min(0).max(1_000_000_000).default(0),
  status: z.enum(["active", "paused", "archived"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const patchPortalSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  id: z.string().trim().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  portalDomain: portalDomainSchema.optional(),
  kycStatus: kycStatusSchema.optional(),
  fairUseTier: fairUseTierSchema.optional(),
  gmvTaxBps: z.literal(0).optional(),
  monthlyGmvCents: z.number().int().min(0).max(100_000_000_000).optional(),
  flatPlanCents: z.number().int().min(0).max(100_000_000).optional(),
  monthlyClicks: z.number().int().min(0).max(1_000_000_000).optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const deletePortalSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
  tenantId: z.string().trim().min(1).max(128).optional(),
  id: z.string().trim().min(1).max(128),
});

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function readNumberField(
  source: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const raw = source[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

function serializePortalRow(row: F43ZeroGmvPartnerPortalRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    partnerSlug: row.partnerSlug,
    portalDomain: row.portalDomain,
    kycStatus: row.kycStatus,
    fairUseTier: row.fairUseTier,
    gmvTaxBps: row.gmvTaxBps,
    status: row.status,
    payloadJson: row.payloadJson,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface F43Handlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF43Handlers(
  runtimeProvider: () => R29Batch9Runtime = () => getR29Batch9Runtime(),
): F43Handlers {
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
      if (!auth.ok) {
        return auth.response;
      }

      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim();
      const rawLimit = Number(url.searchParams.get("limit") || "50");
      const limit = Number.isFinite(rawLimit)
        ? Math.min(100, Math.max(1, Math.trunc(rawLimit)))
        : 50;

      if (id) {
        const item = await runtime.repos.f43PartnerPortal.findById(
          auth.principal.tenantId,
          id,
        );
        if (!item) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Partner portal record not found in tenant scope.",
              },
            },
            404,
          );
        }
        return jsonResponse({
          data: serializePortalRow(item),
          featureCode: FEATURE_CODE,
          zeroGmvTaxGuaranteed: item.gmvTaxBps === 0,
        });
      }

      const items = await runtime.repos.f43PartnerPortal.listByTenant(
        auth.principal.tenantId,
        limit,
      );
      return jsonResponse({
        data: items.map(serializePortalRow),
        count: items.length,
        featureCode: FEATURE_CODE,
        zeroGmvTaxGuaranteed: items.every((item) => item.gmvTaxBps === 0),
      });
    },

    async POST(req: Request): Promise<Response> {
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

      const parsed = createPortalSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid partner portal payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const body = parsed.data;
      const requestedTenantId = extractBatch9TenantId(
        req,
        body.workspaceId || body.tenantId,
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

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical({
        tenantId: auth.principal.tenantId,
        body,
      });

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
                  code: "IDEMPOTENCY_KEY_REUSED",
                  message:
                    "Idempotency-Key was already used with a different payload.",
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

      const taxSummary = calculateZeroGmvTaxSummary({
        monthlyGmvCents: body.monthlyGmvCents,
        flatPlanCents: body.flatPlanCents,
        fairUseTier: body.fairUseTier,
        monthlyClicks: body.monthlyClicks,
      });

      const sessionSignature = signPartnerPortalSession({
        tenantId: auth.principal.tenantId,
        partnerSlug: body.partnerSlug,
        portalDomain: body.portalDomain,
        signingSecret: runtime.signingSecret,
      });

      const payloadJson = {
        taxSummary,
        monthlyGmvCents: body.monthlyGmvCents,
        flatPlanCents: body.flatPlanCents,
        monthlyClicks: body.monthlyClicks,
        sessionSignature,
        metadata: body.metadata ?? {},
      };

      const auditChecksum = computePartnerPortalChecksum({
        tenantId: auth.principal.tenantId,
        partnerSlug: body.partnerSlug,
        portalDomain: body.portalDomain,
        kycStatus: body.kycStatus,
        fairUseTier: body.fairUseTier,
        gmvTaxBps: 0,
        payloadJson,
      });

      const created = await runtime.repos.f43PartnerPortal.create({
        tenantId: auth.principal.tenantId,
        idempotencyKey: idempKey,
        partnerSlug: body.partnerSlug,
        portalDomain: body.portalDomain,
        kycStatus: body.kycStatus,
        fairUseTier: body.fairUseTier,
        gmvTaxBps: 0,
        status: body.status,
        payloadJson,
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
        action: "CREATE_PARTNER_PORTAL",
        amountCents: 0,
        payload: {
          partnerSlug: created.partnerSlug,
          portalDomain: created.portalDomain,
          kycStatus: created.kycStatus,
          fairUseTier: created.fairUseTier,
          gmvTaxBps: 0,
          auditChecksum,
        },
      });

      const responseBody = {
        data: serializePortalRow(created),
        taxSummary,
        sessionSignature,
        featureCode: FEATURE_CODE,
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
      return jsonResponse(responseBody, 201);
    },

    async PATCH(req: Request): Promise<Response> {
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

      const parsed = patchPortalSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid partner portal update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const body = parsed.data;
      const requestedTenantId = extractBatch9TenantId(
        req,
        body.workspaceId || body.tenantId,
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

      const existing = await runtime.repos.f43PartnerPortal.findById(
        auth.principal.tenantId,
        body.id,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Partner portal record not found in tenant scope.",
            },
          },
          404,
        );
      }

      const nextKycStatus = (body.kycStatus ?? existing.kycStatus) as KycStatus;
      if (
        body.kycStatus !== undefined &&
        body.kycStatus !== existing.kycStatus &&
        !isValidKycTransition(existing.kycStatus as KycStatus, body.kycStatus)
      ) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_KYC_TRANSITION",
              message: `Cannot transition KYC status from "${existing.kycStatus}" to "${body.kycStatus}".`,
            },
          },
          409,
        );
      }

      const existingPayload = asRecord(existing.payloadJson);
      const nextDomain = body.portalDomain ?? existing.portalDomain;
      const nextTier = (body.fairUseTier ??
        existing.fairUseTier) as FairUseTier;
      const monthlyGmvCents =
        body.monthlyGmvCents ??
        readNumberField(existingPayload, "monthlyGmvCents", 0);
      const flatPlanCents =
        body.flatPlanCents ??
        readNumberField(existingPayload, "flatPlanCents", 9_900);
      const monthlyClicks =
        body.monthlyClicks ??
        readNumberField(existingPayload, "monthlyClicks", 0);

      const taxSummary = calculateZeroGmvTaxSummary({
        monthlyGmvCents,
        flatPlanCents,
        fairUseTier: nextTier,
        monthlyClicks,
      });

      const sessionSignature = signPartnerPortalSession({
        tenantId: auth.principal.tenantId,
        partnerSlug: existing.partnerSlug,
        portalDomain: nextDomain,
        signingSecret: runtime.signingSecret,
      });

      const nextPayloadJson = {
        ...existingPayload,
        taxSummary,
        monthlyGmvCents,
        flatPlanCents,
        monthlyClicks,
        sessionSignature,
        metadata: body.metadata ?? asRecord(existingPayload.metadata),
      };

      const auditChecksum = computePartnerPortalChecksum({
        tenantId: auth.principal.tenantId,
        partnerSlug: existing.partnerSlug,
        portalDomain: nextDomain,
        kycStatus: nextKycStatus,
        fairUseTier: nextTier,
        gmvTaxBps: 0,
        payloadJson: nextPayloadJson,
      });

      try {
        const updated = await runtime.repos.f43PartnerPortal.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: body.id,
          expectedVersion: body.expectedVersion,
          data: {
            portalDomain: nextDomain,
            kycStatus: nextKycStatus,
            fairUseTier: nextTier,
            gmvTaxBps: 0,
            status: body.status ?? existing.status,
            payloadJson: nextPayloadJson,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_PARTNER_PORTAL",
          amountCents: 0,
          payload: {
            previousKycStatus: existing.kycStatus,
            kycStatus: updated.kycStatus,
            fairUseTier: updated.fairUseTier,
            gmvTaxBps: 0,
            version: updated.version,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          data: serializePortalRow(updated),
          taxSummary,
          sessionSignature,
          featureCode: FEATURE_CODE,
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: err.message,
              },
            },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: err.message,
              },
            },
            404,
          );
        }
        throw err;
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const url = new URL(req.url);
      let bodyId = "";
      let bodyTenant = "";

      if (req.headers.get("content-type")?.includes("application/json")) {
        try {
          const parsed = deletePortalSchema.safeParse(await req.json());
          if (parsed.success) {
            bodyId = parsed.data.id;
            bodyTenant = parsed.data.workspaceId || parsed.data.tenantId || "";
          }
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
      }

      const id = (bodyId || url.searchParams.get("id") || "").trim();
      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Missing required partner portal id.",
            },
          },
          400,
        );
      }

      const requestedTenantId = extractBatch9TenantId(req, bodyTenant);
      const auth = await authorizeBatch9Request({
        req,
        requestedTenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const deleted = await runtime.repos.f43PartnerPortal.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Partner portal record not found in tenant scope.",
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
        action: "DELETE_PARTNER_PORTAL",
        amountCents: 0,
        payload: { id, gmvTaxBps: 0 },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse({
        deleted: true,
        id,
        featureCode: FEATURE_CODE,
      });
    },
  };
}

export async function GET(req: Request): Promise<Response> {
  return createF43Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF43Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF43Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF43Handlers().DELETE(req);
}
