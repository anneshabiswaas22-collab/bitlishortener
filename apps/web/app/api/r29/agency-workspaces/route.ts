import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch14Request,
  extractBatch14TenantId,
  getR29Batch14Runtime,
  type R29Batch14Runtime,
} from "@/lib/r29/batch14/composition-root";
import {
  computeUnifiedAgencyBill,
  verifyClientIsolationBoundary,
  type AgencyBillingTier,
} from "@/lib/r29/agency-workspaces/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const billingTierSchema = z.enum(["agency_199", "agency_499"]);

const createAgencyWorkspaceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  agencyKey: z.string().min(2).max(120),
  billingTier: billingTierSchema,
  clientTenantIds: z.array(z.string()).max(500).default([]),
  clientCount: z.number().int().min(0).max(10_000).optional(),
});

const patchAgencyWorkspaceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  billingTier: billingTierSchema.optional(),
  clientTenantIds: z.array(z.string()).max(500).optional(),
  clientCount: z.number().int().min(0).max(10_000).optional(),
  status: z.enum(["active", "suspended", "archived"]).optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resolveAgencyBillingTier(value: string): AgencyBillingTier {
  return value === "agency_499" ? "agency_499" : "agency_199";
}

export function createF68Handlers(
  runtimeProvider: () => R29Batch14Runtime = () => getR29Batch14Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f68AgencyWorkspaces.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F68",
        tenantId: auth.principal.tenantId,
        items,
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

      const parsed = createAgencyWorkspaceSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid agency workspace payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F68",
          idempKey,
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

      const isolation = verifyClientIsolationBoundary({
        parentTenantId: tenantId,
        clientTenantIds: parsed.data.clientTenantIds,
      });
      if (!isolation.isolated) {
        return jsonResponse(
          {
            error: {
              code: "CLIENT_ISOLATION_VIOLATION",
              message: "Client tenant isolation boundary check failed.",
              violations: isolation.violations,
            },
          },
          400,
        );
      }

      const clientCount =
        isolation.normalizedClientIds.length > 0
          ? Math.max(
              parsed.data.clientCount ?? 0,
              isolation.normalizedClientIds.length,
            )
          : (parsed.data.clientCount ?? 0);

      const billing = computeUnifiedAgencyBill({
        billingTier: parsed.data.billingTier,
        clientCount,
      });

      const payloadJson = {
        clientTenantIds: isolation.normalizedClientIds,
        isolation,
        billing,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f68AgencyWorkspaces.create({
        tenantId,
        idempotencyKey: idempKey,
        agencyKey: parsed.data.agencyKey,
        clientCount,
        billingTier: billing.billingTier,
        monthlyCents: billing.totalMonthlyCents,
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F68",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "agency_workspace.created",
        amountCents: billing.totalMonthlyCents,
        payload: {
          agencyKey: created.agencyKey,
          billingTier: billing.billingTier,
          clientCount,
          totalMonthlyCents: billing.totalMonthlyCents,
        },
      });

      const responseBody = {
        feature: "R29-F68",
        item: created,
        billing,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F68",
          idempKey,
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

      const parsed = patchAgencyWorkspaceSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid agency workspace patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const existing = await runtime.repos.f68AgencyWorkspaces.findById(
        tenantId,
        parsed.data.id,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Agency workspace not found.",
            },
          },
          404,
        );
      }

      const existingPayloadObj =
        existing.payloadJson &&
        typeof existing.payloadJson === "object" &&
        !Array.isArray(existing.payloadJson)
          ? (existing.payloadJson as Record<string, unknown>)
          : {};
      const existingClientIds = Array.isArray(
        existingPayloadObj.clientTenantIds,
      )
        ? (existingPayloadObj.clientTenantIds as string[])
        : [];
      const candidateClientIds =
        parsed.data.clientTenantIds ?? existingClientIds;

      const isolation = verifyClientIsolationBoundary({
        parentTenantId: tenantId,
        clientTenantIds: candidateClientIds,
      });
      if (!isolation.isolated) {
        return jsonResponse(
          {
            error: {
              code: "CLIENT_ISOLATION_VIOLATION",
              message: "Client tenant isolation boundary check failed.",
              violations: isolation.violations,
            },
          },
          400,
        );
      }

      const billingTier =
        parsed.data.billingTier ??
        resolveAgencyBillingTier(existing.billingTier);
      const clientCount =
        parsed.data.clientTenantIds !== undefined
          ? Math.max(
              parsed.data.clientCount ?? 0,
              isolation.normalizedClientIds.length,
            )
          : (parsed.data.clientCount ?? existing.clientCount);

      const billing = computeUnifiedAgencyBill({
        billingTier,
        clientCount,
      });

      const payloadJson = {
        ...existingPayloadObj,
        clientTenantIds: isolation.normalizedClientIds,
        isolation,
        billing,
      };
      const auditChecksum = sha256Canonical(payloadJson);

      let updated;
      try {
        updated = await runtime.repos.f68AgencyWorkspaces.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            clientCount,
            billingTier: billing.billingTier,
            monthlyCents: billing.totalMonthlyCents,
            status: parsed.data.status ?? existing.status,
            payloadJson,
            auditChecksum,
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

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F68",
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: "agency_workspace.updated",
        amountCents: billing.totalMonthlyCents,
        payload: {
          agencyKey: updated.agencyKey,
          billingTier: billing.billingTier,
          clientCount,
          totalMonthlyCents: billing.totalMonthlyCents,
          status: updated.status,
        },
      });

      return jsonResponse({ feature: "R29-F68", item: updated, billing }, 200);
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Missing query param id." } },
          400,
        );
      }

      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: extractBatch14TenantId(req),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const deleted = await runtime.repos.f68AgencyWorkspaces.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Agency workspace not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F68",
        entityId: id,
        actorId: auth.principal.actorId,
        action: "agency_workspace.deleted",
        amountCents: 0,
        payload: { id },
      });

      return jsonResponse({ feature: "R29-F68", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF68Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
