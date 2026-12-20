import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch16Request,
  extractBatch16TenantId,
  getR29Batch16Runtime,
  type R29Batch16Runtime,
} from "@/lib/r29/batch16/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  DisallowedOpenWeightLicenseError,
  evaluateOpenWeightModelGate,
  isAllowedOpenWeightLicense,
  ALLOWED_OPEN_WEIGHT_LICENSES,
  OPEN_WEIGHT_TASK_DOMAINS,
} from "@/lib/r29/open-weight-ml-eval/service";

function computeSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const evalStatusEnum = z.enum([
  "pending",
  "passed",
  "failed",
  "approved",
  "rejected",
  "archived",
]);

const createOpenWeightMlEvalSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  evalRunKey: z
    .string()
    .min(2)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/),
  taskDomain: z.enum(OPEN_WEIGHT_TASK_DOMAINS),
  modelId: z
    .string()
    .min(2)
    .max(160)
    .regex(/^[a-zA-Z0-9._:/-]+$/),
  licenseSpdx: z.string().min(1).max(64),
  f1Score: z.number().min(0).max(1),
  p95LatencyMs: z.number().nonnegative(),
  maxLatencyMs: z.number().positive(),
  status: evalStatusEnum.optional(),
});

const patchOpenWeightMlEvalSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  status: evalStatusEnum.optional(),
  modelId: z
    .string()
    .min(2)
    .max(160)
    .regex(/^[a-zA-Z0-9._:/-]+$/)
    .optional(),
  licenseSpdx: z.string().min(1).max(64).optional(),
  f1Score: z.number().min(0).max(1).optional(),
  p95LatencyMs: z.number().nonnegative().optional(),
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function createF79Handlers(
  runtimeProvider: () => R29Batch16Runtime = getR29Batch16Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch16TenantId(req);
      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const items =
        await runtime.repos.f79OpenWeightMlEval.listByTenant(tenantId);
      return jsonResponse({ feature: "R29-F79", items });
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

      const parsed = createOpenWeightMlEvalSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid open-weight ML evaluation payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch16TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch16Request({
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
          "R29-F79",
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

      let gate;
      try {
        gate = evaluateOpenWeightModelGate({
          taskDomain: parsed.data.taskDomain,
          modelId: parsed.data.modelId,
          licenseSpdx: parsed.data.licenseSpdx,
          f1Score: parsed.data.f1Score,
          p95LatencyMs: parsed.data.p95LatencyMs,
          maxLatencyMs: parsed.data.maxLatencyMs,
        });
      } catch (err) {
        if (err instanceof DisallowedOpenWeightLicenseError) {
          return jsonResponse(
            {
              error: {
                code: "DISALLOWED_LICENSE",
                message: err.message,
                licenseSpdx: err.licenseSpdx,
                allowedLicenses: err.allowedLicenses,
              },
            },
            422,
          );
        }
        throw err;
      }

      const status = parsed.data.status ?? (gate.passed ? "passed" : "failed");
      const auditChecksum = computeSha256Hex(
        `R29-F79:${tenantId}:${parsed.data.evalRunKey}:${gate.artifactSha256}:${status}`,
      );

      const created = await runtime.repos.f79OpenWeightMlEval.create({
        tenantId,
        idempotencyKey: idempKey,
        evalRunKey: parsed.data.evalRunKey,
        taskDomain: gate.taskDomain,
        modelId: gate.modelId,
        f1Score: gate.f1Score,
        p95LatencyMs: gate.p95LatencyMs,
        artifactSha256: gate.artifactSha256,
        status,
        payloadJson: {
          licenseSpdx: gate.licenseSpdx,
          maxLatencyMs: gate.maxLatencyMs,
          minF1Threshold: gate.minF1Threshold,
          meetsF1Threshold: gate.meetsF1Threshold,
          meetsLatencyBudget: gate.meetsLatencyBudget,
          passed: gate.passed,
          reasons: gate.reasons,
        },
        auditChecksum,
        createdBy: auth.principal.actorId,
        updatedBy: auth.principal.actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F79",
        entityId: created.id,
        action: "create",
        actorId: auth.principal.actorId,
        payload: {
          evalRunKey: created.evalRunKey,
          taskDomain: created.taskDomain,
          modelId: created.modelId,
          licenseSpdx: gate.licenseSpdx,
          f1Score: created.f1Score,
          p95LatencyMs: created.p95LatencyMs,
          artifactSha256: created.artifactSha256,
          gatePassed: gate.passed,
        },
      });

      const responseBody = {
        feature: "R29-F79",
        item: created,
        gate,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: "R29-F79",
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

      const parsed = patchOpenWeightMlEvalSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid open-weight ML evaluation update payload.",
              issues: parsed.error.issues,
            },
          },
          422,
        );
      }

      if (
        parsed.data.licenseSpdx !== undefined &&
        !isAllowedOpenWeightLicense(parsed.data.licenseSpdx)
      ) {
        return jsonResponse(
          {
            error: {
              code: "DISALLOWED_LICENSE",
              message: `License "${parsed.data.licenseSpdx.trim()}" is not in the approved open-weight allowlist (${ALLOWED_OPEN_WEIGHT_LICENSES.join(", ")}).`,
              licenseSpdx: parsed.data.licenseSpdx.trim(),
              allowedLicenses: ALLOWED_OPEN_WEIGHT_LICENSES,
            },
          },
          422,
        );
      }

      const tenantId = extractBatch16TenantId(
        req,
        parsed.data.workspaceId ?? parsed.data.tenantId,
      );
      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      let updated;
      try {
        updated = await runtime.repos.f79OpenWeightMlEval.updateOptimistic({
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            ...(parsed.data.status !== undefined
              ? { status: parsed.data.status }
              : {}),
            ...(parsed.data.modelId !== undefined
              ? { modelId: parsed.data.modelId }
              : {}),
            ...(parsed.data.f1Score !== undefined
              ? { f1Score: parsed.data.f1Score }
              : {}),
            ...(parsed.data.p95LatencyMs !== undefined
              ? { p95LatencyMs: parsed.data.p95LatencyMs }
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
                message: "Open-weight ML evaluation not found.",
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
                message: "Open-weight ML evaluation version mismatch.",
              },
            },
            409,
          );
        }
        throw err;
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F79",
        entityId: updated.id,
        action: "update",
        actorId: auth.principal.actorId,
        payload: {
          status: updated.status,
          modelId: updated.modelId,
          f1Score: updated.f1Score,
          p95LatencyMs: updated.p95LatencyMs,
          version: updated.version,
        },
      });

      return jsonResponse({ feature: "R29-F79", item: updated });
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const tenantId = extractBatch16TenantId(req);
      const id = new URL(req.url).searchParams.get("id")?.trim() || "";
      if (!id) {
        return jsonResponse(
          {
            error: { code: "MISSING_ID", message: "Query param id required." },
          },
          400,
        );
      }

      const auth = await authorizeBatch16Request({
        req,
        requestedTenantId: tenantId,
        requiredAction: "admin",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const deleted = await runtime.repos.f79OpenWeightMlEval.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Open-weight ML evaluation not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: "R29-F79",
        entityId: id,
        action: "delete",
        actorId: auth.principal.actorId,
        payload: { deleted: true },
      });

      return jsonResponse({ feature: "R29-F79", deleted: true, id });
    },
  };
}

const defaultHandlers = createF79Handlers();
export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
