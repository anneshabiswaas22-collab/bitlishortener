import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch7Request,
  extractBatch7TenantId,
  getR29Batch7Runtime,
  type R29Batch7Runtime,
} from "@/lib/r29/batch7/composition-root";
import type { F35AutonomousAgentRunRow } from "@/lib/r29/batch7/prisma-repositories";

export const F35_FEATURE_CODE = "R29-F35";
export const F35_ROUTE_KEY =
  "/api/v2/bitlishortener/self-optimizing-autonomous-domain-agent-v2";
export const F35_CLOUD_EVENT_TYPE =
  "com.meridian.r29.self_optimizing_autonomous_domain_agent_v2.v1";

export type AgentRunState =
  | "planned"
  | "executing"
  | "verifying"
  | "completed"
  | "failed"
  | "halted";

const ALLOWED_AGENT_TRANSITIONS: Record<AgentRunState, AgentRunState[]> = {
  planned: ["executing", "halted", "failed"],
  executing: ["verifying", "halted", "failed"],
  verifying: ["completed", "executing", "halted", "failed"],
  completed: [],
  failed: [],
  halted: [],
};

export function isValidAgentRunTransition(
  from: AgentRunState,
  to: AgentRunState,
): boolean {
  if (from === to) return true;
  return ALLOWED_AGENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export const f35CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  runKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  domainScope: z.string().min(2).max(128),
  maxSteps: z.number().int().min(1).max(32).default(8),
  objective: z.string().min(3).max(2000),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f35UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  runState: z
    .enum([
      "planned",
      "executing",
      "verifying",
      "completed",
      "failed",
      "halted",
    ])
    .optional(),
  completedSteps: z.number().int().min(0).max(32).optional(),
  status: z.enum(["active", "archived"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f35DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Canonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function buildBoundedExecutionPlan(params: {
  domainScope: string;
  objective: string;
  maxSteps: number;
}): {
  steps: Array<{
    step: number;
    phase: "plan" | "act" | "verify";
    summary: string;
  }>;
  estimatedSpinUpMs: number;
  withinSla: boolean;
  planDigest: string;
} {
  const clamped = Math.min(32, Math.max(1, params.maxSteps));
  const steps: Array<{
    step: number;
    phase: "plan" | "act" | "verify";
    summary: string;
  }> = [
    {
      step: 1,
      phase: "plan",
      summary: `Scope domain ${params.domainScope} constraints`,
    },
    ...(clamped >= 2
      ? [
          {
            step: 2,
            phase: "act" as const,
            summary: `Execute bounded optimization for: ${params.objective.slice(0, 80)}`,
          },
        ]
      : []),
    ...(clamped >= 3
      ? [
          {
            step: 3,
            phase: "verify" as const,
            summary: `Verify KPI lift and guardrail compliance`,
          },
        ]
      : []),
  ];
  const estimatedSpinUpMs = 420;
  return {
    steps,
    estimatedSpinUpMs,
    withinSla: estimatedSpinUpMs < 1500,
    planDigest: sha256Canonical({
      domainScope: params.domainScope,
      objective: params.objective,
      maxSteps: clamped,
    }),
  };
}

function serializeF35(row: F35AutonomousAgentRunRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    runKey: row.runKey,
    domainScope: row.domainScope,
    runState: row.runState,
    maxSteps: row.maxSteps,
    status: row.status,
    objective: typeof payload.objective === "string" ? payload.objective : "",
    completedSteps:
      typeof payload.completedSteps === "number" ? payload.completedSteps : 0,
    plan: payload.plan ?? null,
    metadata: payload.metadata ?? {},
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildCloudEvent(params: {
  tenantId: string;
  action: string;
  entityId: string;
  data: Record<string, unknown>;
}) {
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: F35_ROUTE_KEY,
    type: F35_CLOUD_EVENT_TYPE,
    time: new Date().toISOString(),
    tenantid: params.tenantId,
    action: params.action,
    subject: params.entityId,
    data: params.data,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF35Handlers(
  runtimeOverrides?: Partial<R29Batch7Runtime>,
) {
  const getRuntime = () => getR29Batch7Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch7TenantId(req);
      const auth = await authorizeBatch7Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const url = new URL(req.url);
        const id = url.searchParams.get("id");
        if (id) {
          const row = await runtime.repos.f35Agent.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Autonomous agent run not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF35(row) });
        }

        const rows = await runtime.repos.f35Agent.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF35),
          count: rows.length,
        });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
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

      const parsed = f35CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid autonomous agent run payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch7TenantId(req, input.workspaceId);
      const auth = await authorizeBatch7Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            tenantId,
            F35_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const plan = buildBoundedExecutionPlan({
          domainScope: input.domainScope,
          objective: input.objective,
          maxSteps: input.maxSteps,
        });
        const payloadJson = {
          objective: input.objective,
          completedSteps: 0,
          plan,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F35_FEATURE_CODE,
          tenantId,
          runKey: input.runKey,
          domainScope: input.domainScope,
          planDigest: plan.planDigest,
        });

        const created = await runtime.repos.f35Agent.create({
          tenantId,
          idempotencyKey: idempKey,
          runKey: input.runKey,
          domainScope: input.domainScope,
          runState: "planned",
          maxSteps: input.maxSteps,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F35_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            runKey: input.runKey,
            domainScope: input.domainScope,
            maxSteps: input.maxSteps,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF35(created),
          plan,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              runKey: input.runKey,
              domainScope: input.domainScope,
              runState: "planned",
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F35_ROUTE_KEY,
            idempKey,
            requestHash: sha256Canonical(input),
            responseCode: 201,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responsePayload, 201);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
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

      const parsed = f35UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid autonomous agent run update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch7TenantId(req, input.workspaceId);
      const auth = await authorizeBatch7Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const existing = await runtime.repos.f35Agent.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Autonomous agent run not found.",
              },
            },
            404,
          );
        }

        const currentState = existing.runState as AgentRunState;
        const nextState = input.runState ?? currentState;
        if (!isValidAgentRunTransition(currentState, nextState)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Cannot transition agent run from ${currentState} to ${nextState}.`,
              },
            },
            409,
          );
        }

        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextCompletedSteps =
          input.completedSteps ??
          (typeof existingPayload.completedSteps === "number"
            ? existingPayload.completedSteps
            : 0);
        if (nextCompletedSteps > existing.maxSteps) {
          return jsonResponse(
            {
              error: {
                code: "STEP_BUDGET_EXCEEDED",
                message: `Completed steps (${nextCompletedSteps}) exceed maxSteps (${existing.maxSteps}).`,
              },
            },
            409,
          );
        }

        const nextStatus = input.status ?? existing.status;
        const nextPayload = {
          ...existingPayload,
          completedSteps: nextCompletedSteps,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F35_FEATURE_CODE,
          tenantId,
          id: existing.id,
          runState: nextState,
          completedSteps: nextCompletedSteps,
          status: nextStatus,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f35Agent.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            runState: nextState,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F35_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            runState: nextState,
            completedSteps: nextCompletedSteps,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF35(updated),
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: { runState: nextState, completedSteps: nextCompletedSteps },
          }),
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: err.message } },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Autonomous agent run not found.",
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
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

      const parsed = f35DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid autonomous agent run delete payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch7TenantId(req, input.workspaceId);
      const auth = await authorizeBatch7Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f35Agent.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Autonomous agent run not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F35_FEATURE_CODE,
          entityId: input.id,
          actorId: auth.principal.actorId,
          action: "DELETE",
          payload: { id: input.id },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ deleted: true, id: input.id });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
    },
  };
}
