import { z } from "zod";
import { OptimisticLockConflictError } from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch13Request,
  extractBatch13TenantId,
  getR29Batch13Runtime,
  type R29Batch13Runtime,
} from "@/lib/r29/batch13/composition-root";
import { hashGatedLinkPassword } from "@/lib/r29/gated-links/service";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const createGateSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  linkKey: z.string().min(2).max(120),
  password: z.string().min(6).max(128),
  clickCap: z.number().int().min(1).max(1_000_000).default(1000),
  allowedCountries: z
    .array(z.string().length(2))
    .min(1)
    .max(50)
    .default(["US", "IN", "GB"]),
  expiresAtIso: z.string().min(10).max(64),
});

const patchGateSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "expired"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF65Handlers(
  runtimeProvider: () => R29Batch13Runtime = () => getR29Batch13Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(req),
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f65GatedLinks.listByTenant(
        auth.principal.tenantId,
      );
      return jsonResponse({
        feature: "R29-F65",
        tenantId: auth.principal.tenantId,
        items: items.map((item) => ({
          ...item,
          passwordHash: "[REDACTED]",
        })),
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

      const parsed = createGateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid gated link payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      if (Number.isNaN(Date.parse(parsed.data.expiresAtIso))) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_EXPIRY",
              message: "expiresAtIso must be a valid ISO-8601 timestamp.",
            },
          },
          422,
        );
      }

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical({
        linkKey: parsed.data.linkKey,
        clickCap: parsed.data.clickCap,
        allowedCountries: parsed.data.allowedCountries,
        expiresAtIso: parsed.data.expiresAtIso,
      });

      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F65",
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

      const passwordHash = hashGatedLinkPassword(parsed.data.password);
      const normalizedCountries = parsed.data.allowedCountries
        .map((c) => c.toUpperCase())
        .join(",");
      const payloadJson = {
        clickCap: parsed.data.clickCap,
        allowedCountries: normalizedCountries,
        expiresAtIso: parsed.data.expiresAtIso,
        hashAlgorithm: "pbkdf2_sha256",
      };
      const auditChecksum = sha256Canonical(payloadJson);

      const created = await runtime.repos.f65GatedLinks.create({
        tenantId,
        idempotencyKey: idempKey,
        linkKey: parsed.data.linkKey,
        passwordHash,
        clickCap: parsed.data.clickCap,
        allowedCountries: normalizedCountries,
        expiresAtIso: parsed.data.expiresAtIso,
        status: "active",
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F65",
        entityId: created.id,
        actorId: auth.principal.actorId,
        action: "gated_link.created",
        amountCents: 0,
        payload: {
          linkKey: created.linkKey,
          clickCap: created.clickCap,
          expiresAtIso: created.expiresAtIso,
        },
      });

      const responseBody = {
        feature: "R29-F65",
        item: { ...created, passwordHash: "[REDACTED]" },
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F65",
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

      const parsed = patchGateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid gated link patch payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(
          req,
          parsed.data.workspaceId ?? parsed.data.tenantId,
        ),
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f65GatedLinks.updateOptimistic({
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

      return jsonResponse(
        {
          feature: "R29-F65",
          item: { ...updated, passwordHash: "[REDACTED]" },
        },
        200,
      );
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

      const auth = await authorizeBatch13Request({
        req,
        requestedTenantId: extractBatch13TenantId(req),
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f65GatedLinks.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "Gated link not found." } },
          404,
        );
      }
      return jsonResponse({ feature: "R29-F65", deleted: true, id }, 200);
    },
  };
}

const defaultHandlers = createF65Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
