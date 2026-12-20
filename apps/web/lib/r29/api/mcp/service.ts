import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch3Request,
  extractBatch3TenantId,
  getR29Batch3Runtime,
  type R29Batch3Runtime,
} from "@/lib/r29/batch3/composition-root";
import type { F12McpInvocationRow } from "@/lib/r29/batch3/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F12_FEATURE_CODE = "R29-F12";
export const F12_ROUTE_KEY =
  "/api/v2/bitlishortener/typed-mcp-server-tool-schema-contract";
export const F12_EVENT_TYPE =
  "com.meridian.r29.typed_mcp_server_tool_schema_contract.v1";

export const f12CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  toolName: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  argumentsJson: z.record(z.string(), z.unknown()),
  capabilityToken: z.string().min(16).max(512).optional(),
  requireApproval: z.boolean().default(true),
  status: z.enum(["active", "paused"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f12UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  approvalState: z
    .enum(["pending_approval", "approved", "executed", "rejected"])
    .optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface McpToolSchemaSpec {
  toolName: string;
  requiredKeys: string[];
  allowedKeys: string[];
  requiresHumanApproval: boolean;
}

const TOOL_CATALOG: Record<string, McpToolSchemaSpec> = {
  "links.create": {
    toolName: "links.create",
    requiredKeys: ["url"],
    allowedKeys: ["url", "domain", "key", "tags"],
    requiresHumanApproval: false,
  },
  "links.delete": {
    toolName: "links.delete",
    requiredKeys: ["linkId"],
    allowedKeys: ["linkId", "reason"],
    requiresHumanApproval: true,
  },
  "domains.provision": {
    toolName: "domains.provision",
    requiredKeys: ["hostname"],
    allowedKeys: ["hostname", "target"],
    requiresHumanApproval: true,
  },
};

export function validateMcpToolArguments(
  toolName: string,
  argumentsJson: Record<string, unknown>,
): { valid: boolean; errors: string[]; requiresHumanApproval: boolean } {
  const spec = TOOL_CATALOG[toolName];
  if (!spec) {
    return {
      valid: Object.keys(argumentsJson).length <= 32,
      errors:
        Object.keys(argumentsJson).length > 32
          ? ["Too many argument keys (max 32)"]
          : [],
      requiresHumanApproval: true,
    };
  }

  const errors: string[] = [];
  for (let i = 0; i < spec.requiredKeys.length; i += 1) {
    const key = spec.requiredKeys[i];
    if (
      !(key in argumentsJson) ||
      argumentsJson[key] === undefined ||
      argumentsJson[key] === null ||
      argumentsJson[key] === ""
    ) {
      errors.push(`Missing required argument: ${key}`);
    }
  }
  const providedKeys = Object.keys(argumentsJson);
  for (let i = 0; i < providedKeys.length; i += 1) {
    const key = providedKeys[i];
    if (!spec.allowedKeys.includes(key)) {
      errors.push(`Unexpected argument key: ${key}`);
    }
  }
  return {
    valid: errors.length === 0,
    errors,
    requiresHumanApproval: spec.requiresHumanApproval,
  };
}

export function signMcpCapabilityToken(
  tenantId: string,
  toolName: string,
  signingSecret: string,
): string {
  return createHmac("sha256", signingSecret)
    .update(`${tenantId}:${toolName}`)
    .digest("hex");
}

export function verifyMcpCapabilityToken(
  token: string,
  tenantId: string,
  toolName: string,
  signingSecret: string,
): boolean {
  const expected = signMcpCapabilityToken(tenantId, toolName, signingSecret);
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

const VALID_APPROVAL_TRANSITIONS: Record<string, string[]> = {
  pending_approval: ["approved", "rejected"],
  approved: ["executed", "rejected"],
  executed: [],
  rejected: [],
};

export function isValidApprovalTransition(
  currentState: string,
  nextState: string,
): boolean {
  if (currentState === nextState) {
    return true;
  }
  const allowed = VALID_APPROVAL_TRANSITIONS[currentState] ?? [];
  return allowed.includes(nextState);
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF12Handlers(
  getRuntime: () => R29Batch3Runtime = getR29Batch3Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f12Mcp.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F12_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows,
            count: rows.length,
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error ? error.message : "Failed to list MCP",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f12CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F12 MCP tool invocation payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const argCheck = validateMcpToolArguments(
        input.toolName,
        input.argumentsJson,
      );
      if (!argCheck.valid) {
        return jsonResponse(
          {
            error: {
              code: "TOOL_SCHEMA_VIOLATION",
              message: "MCP tool arguments failed strict schema validation.",
              details: argCheck.errors,
            },
          },
          422,
        );
      }

      if (input.capabilityToken) {
        const validCap = verifyMcpCapabilityToken(
          input.capabilityToken,
          tenantId,
          input.toolName,
          runtime.signingSecret,
        );
        if (!validCap) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_CAPABILITY_TOKEN",
                message: "R22 MCP capability token failed HMAC verification.",
              },
            },
            403,
          );
        }
      }

      const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(input);

      if (idempotencyKey) {
        const existing = await runtime.repos.idempotency.find(
          tenantId,
          F12_ROUTE_KEY,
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
          return jsonResponse(
            {
              ...(existing.responseJson as Record<string, unknown>),
              idempotentReplay: true,
            },
            existing.responseCode,
          );
        }
      }

      const needsApproval =
        input.requireApproval || argCheck.requiresHumanApproval;
      const approvalState = needsApproval ? "pending_approval" : "executed";
      const auditChecksum = sha256Canonical({
        tenantId,
        toolName: input.toolName,
        approvalState,
        argumentsJson: input.argumentsJson,
      });

      const created: F12McpInvocationRow = await runtime.repos.f12Mcp.create({
        tenantId,
        idempotencyKey,
        toolName: input.toolName,
        approvalState,
        status: input.status,
        payloadJson: {
          argumentsJson: input.argumentsJson,
          requireApproval: needsApproval,
          capabilityVerified: Boolean(input.capabilityToken),
          metadata: input.metadata ?? {},
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      const event = buildCloudEventEnvelope({
        type: F12_EVENT_TYPE,
        source: F12_ROUTE_KEY,
        subject: created.id,
        tenantId,
        data: {
          id: created.id,
          toolName: created.toolName,
          approvalState: created.approvalState,
        },
        signingSecret: runtime.signingSecret,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: F12_FEATURE_CODE,
        action: "CREATE_MCP_INVOCATION",
        actorId: auth.principal.actorId,
        entityId: created.id,
        payload: {
          toolName: created.toolName,
          approvalState: created.approvalState,
        },
      });

      const responsePayload = {
        feature: F12_FEATURE_CODE,
        item: created,
        event,
      };

      if (idempotencyKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: F12_ROUTE_KEY,
          idempKey: idempotencyKey,
          requestHash,
          responseCode: 201,
          responseJson: responsePayload,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responsePayload, 201);
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = getRuntime();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const parsed = f12UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F12 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const existing = await runtime.repos.f12Mcp.findById(tenantId, input.id);
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "MCP invocation record not found.",
            },
          },
          404,
        );
      }

      if (
        input.approvalState &&
        !isValidApprovalTransition(existing.approvalState, input.approvalState)
      ) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_STATE_TRANSITION",
              message: `Cannot transition approval state from ${existing.approvalState} to ${input.approvalState}.`,
            },
          },
          422,
        );
      }

      try {
        const updated = await runtime.repos.f12Mcp.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            ...(input.approvalState
              ? { approvalState: input.approvalState }
              : {}),
            ...(input.status ? { status: input.status } : {}),
            updatedBy: auth.principal.actorId,
            auditChecksum: sha256Canonical({
              id: input.id,
              approvalState: input.approvalState ?? existing.approvalState,
              status: input.status ?? existing.status,
              version: input.expectedVersion + 1,
            }),
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F12_FEATURE_CODE,
          action: "UPDATE_MCP_INVOCATION",
          actorId: auth.principal.actorId,
          entityId: updated.id,
          payload: {
            approvalState: updated.approvalState,
            status: updated.status,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ feature: F12_FEATURE_CODE, item: updated }, 200);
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
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to update MCP invocation.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const requestedTenantId = extractBatch3TenantId(req);

      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      if (!id) {
        return jsonResponse(
          { error: { code: "MISSING_ID", message: "Query id is required." } },
          400,
        );
      }

      const deleted = await runtime.repos.f12Mcp.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "MCP record not found." } },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: F12_FEATURE_CODE,
        action: "DELETE_MCP_INVOCATION",
        actorId: auth.principal.actorId,
        entityId: id,
        payload: { deleted: true },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse(
        { feature: F12_FEATURE_CODE, deleted: true, id },
        200,
      );
    },
  };
}
