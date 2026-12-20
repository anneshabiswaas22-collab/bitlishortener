import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch15Request,
  extractBatch15TenantId,
  getR29Batch15Runtime,
  type R29Batch15Runtime,
} from "@/lib/r29/batch15/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildSovereignHelmPackManifest,
  MissingSovereignComponentsError,
  REQUIRED_SOVEREIGN_COMPONENTS,
} from "@/lib/r29/sovereign-pack/service";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const createSovereignPackSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  releaseKey: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/),
  helmChartVersion: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9._+-]+$/),
  complianceProfile: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/),
  components: z
    .array(z.string().min(1).max(64))
    .min(REQUIRED_SOVEREIGN_COMPONENTS.length)
    .default([...REQUIRED_SOVEREIGN_COMPONENTS]),
  status: z
    .enum(["draft", "published", "deprecated", "revoked"])
    .default("published"),
});

const patchSovereignPackSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["draft", "published", "deprecated", "revoked"]).optional(),
  helmChartVersion: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9._+-]+$/)
    .optional(),
  complianceProfile: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF73Handlers(
  runtimeProvider: () => R29Batch15Runtime = getR29Batch15Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch15TenantId(req);
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items = await runtime.repos.f73SovereignPack.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F73", items });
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

      const parsed = createSovereignPackSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sovereign pack payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch15TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F73",
          idempKey,
        );
        if (replay) {
          if (replay.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency-Key reused with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(replay.responseJson, replay.responseCode);
        }
      }

      let manifest;
      try {
        manifest = buildSovereignHelmPackManifest({
          releaseKey: parsed.data.releaseKey,
          helmChartVersion: parsed.data.helmChartVersion,
          complianceProfile: parsed.data.complianceProfile,
          components: parsed.data.components,
          signingSecret: runtime.signingSecret,
        });
      } catch (err) {
        if (err instanceof MissingSovereignComponentsError) {
          return jsonResponse(
            {
              error: {
                code: "MISSING_COMPONENTS",
                message: err.message,
                missingComponents: err.missingComponents,
              },
            },
            422,
          );
        }
        throw err;
      }

      const auditChecksum = computeSha256Hex(
        `R29-F73:${tenantId}:${manifest.releaseKey}:${manifest.manifestSha256}:${manifest.attestationSig}`,
      );

      const created = await runtime.repos.f73SovereignPack.create({
        tenantId,
        idempotencyKey: idempKey,
        releaseKey: manifest.releaseKey,
        helmChartVersion: manifest.helmChartVersion,
        complianceProfile: manifest.complianceProfile,
        manifestSha256: manifest.manifestSha256,
        status: parsed.data.status,
        payloadJson: {
          components: manifest.components,
          helmInstallCommand: manifest.helmInstallCommand,
          attestationSig: manifest.attestationSig,
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F73",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          releaseKey: created.releaseKey,
          helmChartVersion: created.helmChartVersion,
          complianceProfile: created.complianceProfile,
          manifestSha256: created.manifestSha256,
        },
      });

      const responseBody = {
        feature: "R29-F73",
        item: created,
        manifest,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F73",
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

      const parsed = patchSovereignPackSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid sovereign pack update payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch15TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f73SovereignPack.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            ...(parsed.data.status ? { status: parsed.data.status } : {}),
            ...(parsed.data.helmChartVersion !== undefined
              ? { helmChartVersion: parsed.data.helmChartVersion }
              : {}),
            ...(parsed.data.complianceProfile !== undefined
              ? { complianceProfile: parsed.data.complianceProfile }
              : {}),
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Sovereign pack not found.",
              },
            },
            404,
          );
        }
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "Sovereign pack version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F73",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: {
          status: updated.status,
          helmChartVersion: updated.helmChartVersion,
          complianceProfile: updated.complianceProfile,
          version: updated.version,
        },
      });

      return jsonResponse({ feature: "R29-F73", item: updated });
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch15TenantId(req);
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          {
            error: { code: "MISSING_ID", message: "Query param id required." },
          },
          400,
        );
      }

      const auth = await authorizeBatch15Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f73SovereignPack.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Sovereign pack not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F73",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F73", deleted: true, id });
    },
  };
}

const defaultHandlers = createF73Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
