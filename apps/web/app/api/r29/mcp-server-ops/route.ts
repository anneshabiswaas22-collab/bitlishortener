import { z } from "zod";
import {
  authorizeBatch14Request,
  extractBatch14TenantId,
  getR29Batch14Runtime,
  type R29Batch14Runtime,
} from "@/lib/r29/batch14/composition-root";
import {
  APPROVED_MCP_SCOPES,
  evaluateMcpToolCall,
  signMcpPolicyAttestation,
} from "@/lib/r29/mcp-server-ops/service";
import { createHash } from "node:crypto";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const createMcpPolicySchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  toolPolicyKey: z.string().min(2).max(120),
  allowedScopes: z.array(z.enum(APPROVED_MCP_SCOPES)).min(1),
  maxCallsPerMin: z.number().int().min(1).max(600).default(60),
  status: z.enum(["active", "paused", "revoked"]).default("active"),
});

const patchMcpPolicySchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "revoked"]).optional(),
  maxCallsPerMin: z.number().int().min(1).max(600).optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF70Handlers(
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

      const items = await runtime.repos.f70McpServerOps.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F70", items });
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

      const parsed = createMcpPolicySchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid MCP policy payload.",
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
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = computeSha256Hex(JSON.stringify(parsed.data));
      if (idempKey) {
        const replay = await runtime.repos.idempotency.find(
          tenantId,
          "R29-F70",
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

      const attestationSig = signMcpPolicyAttestation({
        tenantId,
        toolPolicyKey: parsed.data.toolPolicyKey,
        allowedScopes: parsed.data.allowedScopes,
        maxCallsPerMin: parsed.data.maxCallsPerMin,
        signingSecret: runtime.signingSecret,
      });

      const selfCheck = evaluateMcpToolCall({
        requestedScope: parsed.data.allowedScopes[0],
        allowedScopes: parsed.data.allowedScopes,
        callsThisMinute: 0,
        maxCallsPerMin: parsed.data.maxCallsPerMin,
      });

      const auditChecksum = computeSha256Hex(
        `R29-F70:${tenantId}:${parsed.data.toolPolicyKey}:${attestationSig}`,
      );

      const created = await runtime.repos.f70McpServerOps.create({
        tenantId,
        idempotencyKey: idempKey,
        toolPolicyKey: parsed.data.toolPolicyKey,
        allowedScopes: parsed.data.allowedScopes.join(","),
        maxCallsPerMin: parsed.data.maxCallsPerMin,
        attestationSig,
        status: parsed.data.status,
        payloadJson: {
          allowedScopes: parsed.data.allowedScopes,
          selfCheck,
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F70",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          toolPolicyKey: created.toolPolicyKey,
          maxCallsPerMin: created.maxCallsPerMin,
        },
      });

      const responseBody = {
        feature: "R29-F70",
        item: created,
        attestationSig,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F70",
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

      const parsed = patchMcpPolicySchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid MCP policy update payload.",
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
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f70McpServerOps.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            ...(parsed.data.status ? { status: parsed.data.status } : {}),
            ...(parsed.data.maxCallsPerMin !== undefined
              ? { maxCallsPerMin: parsed.data.maxCallsPerMin }
              : {}),
            updatedBy: auth.principal.actorId,
          },
        });
      } catch (err) {
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: "MCP policy not found." } },
            404,
          );
        }
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "MCP policy version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F70",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: {
          status: updated.status,
          maxCallsPerMin: updated.maxCallsPerMin,
          version: updated.version,
        },
      });

      return jsonResponse({ feature: "R29-F70", item: updated });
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
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f70McpServerOps.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "MCP policy not found." } },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F70",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F70", deleted: true, id });
    },
  };
}

const defaultHandlers = createF70Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
