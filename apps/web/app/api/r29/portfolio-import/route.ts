import { z } from "zod";
import {
  authorizeBatch14Request,
  extractBatch14TenantId,
  getR29Batch14Runtime,
  type R29Batch14Runtime,
} from "@/lib/r29/batch14/composition-root";
import { planZeroDowntimePortfolioImport } from "@/lib/r29/portfolio-import/service";
import { createHash } from "node:crypto";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const importLinkSchema = z.object({
  slug: z.string().min(1).max(128),
  destinationUrl: z.string().url().max(2048),
  customDomain: z.string().max(255).optional(),
});

const createImportSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  importJobKey: z.string().min(2).max(120),
  sourcePlatform: z.enum(["bitly", "rebrandly", "dub", "csv"]).default("bitly"),
  links: z.array(importLinkSchema).min(1).max(1000),
  existingSlugs: z.array(z.string()).default([]),
  status: z
    .enum(["staged", "executing", "completed", "archived"])
    .default("staged"),
});

const patchImportSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["staged", "executing", "completed", "archived"]),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF66Handlers(
  runtimeProvider: () => R29Batch14Runtime = getR29Batch14Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch14TenantId(req);
      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items =
        await runtime.repos.f66PortfolioImport.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F66", items });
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

      const parsed = createImportSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid portfolio import payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch14TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F66",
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

      const plan = planZeroDowntimePortfolioImport({
        sourcePlatform: parsed.data.sourcePlatform,
        links: parsed.data.links,
        existingSlugs: parsed.data.existingSlugs,
      });

      const auditChecksum = computeSha256Hex(
        `R29-F66:${tenantId}:${parsed.data.importJobKey}:${plan.manifestSha256}`,
      );

      const created = await runtime.repos.f66PortfolioImport.create({
        tenantId,
        idempotencyKey: idempKey,
        importJobKey: parsed.data.importJobKey,
        sourcePlatform: parsed.data.sourcePlatform,
        totalLinks: plan.totalLinks,
        conflictCount: plan.conflictCount,
        manifestSha256: plan.manifestSha256,
        status: parsed.data.status,
        payloadJson: {
          acceptedLinks: plan.acceptedLinks,
          conflicts: plan.conflicts,
          dnsCutoverSteps: plan.dnsCutoverSteps,
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F66",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          importJobKey: created.importJobKey,
          sourcePlatform: created.sourcePlatform,
          totalLinks: created.totalLinks,
          conflictCount: created.conflictCount,
        },
      });

      const responseBody = {
        feature: "R29-F66",
        item: created,
        plan,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F66",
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

      const parsed = patchImportSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid portfolio import update payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch14TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f66PortfolioImport.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            status: parsed.data.status,
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: "Import job not found." } },
            404,
          );
        }
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "Import job version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F66",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: { status: updated.status, version: updated.version },
      });

      return jsonResponse({ feature: "R29-F66", item: updated });
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch14TenantId(req);
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          {
            error: { code: "MISSING_ID", message: "Query param id required." },
          },
          400,
        );
      }
      const auth = await authorizeBatch14Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f66PortfolioImport.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "Import job not found." } },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F66",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F66", deleted: true, id });
    },
  };
}

const defaultHandlers = createF66Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
