import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch6Request,
  extractBatch6TenantId,
  getR29Batch6Runtime,
  type R29Batch6Runtime,
} from "@/lib/r29/batch6/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  canonicalJson,
} from "@/lib/r29/shared/resilience";

export const F30_FEATURE_CODE = "R29-F30";
export const F30_ROUTE_KEY =
  "/api/v2/bitlishortener/r34-neural-ocr-r43-attachment-ingestion";
export const F30_EVENT_TYPE =
  "com.meridian.r29.r34_neural_ocr_r43_attachment_ingestion.v1";

export type OcrEngineTier = "tesseract" | "surya" | "paddle" | "minicpm-v";
export type OcrJobState = "queued" | "extracting" | "completed" | "failed";

export interface OcrJobManifest {
  jobKey: string;
  engineTier: OcrEngineTier;
  pageCount: number;
  jobState: OcrJobState;
  confidenceScore: number;
  hasComplexTables: boolean;
  attachmentMimeType?: string;
  attachmentSha256?: string;
  sourceUrl?: string;
  extractedTextDigest?: string;
  errorReason?: string;
  metadata?: Record<string, unknown>;
}

const OCR_ALLOWED_TRANSITIONS: Record<
  OcrJobState,
  ReadonlyArray<OcrJobState>
> = {
  queued: ["extracting"],
  extracting: ["completed", "failed"],
  completed: [],
  failed: [],
};

export function selectOcrEngineTier(
  confidenceScore: number,
  hasComplexTables: boolean,
): OcrEngineTier {
  const clamped = Number.isFinite(confidenceScore)
    ? Math.max(0, Math.min(1, confidenceScore))
    : 0;

  if (hasComplexTables) {
    return clamped < 0.7 ? "minicpm-v" : "paddle";
  }

  if (clamped >= 0.9) return "tesseract";
  if (clamped >= 0.7) return "surya";
  if (clamped >= 0.45) return "paddle";
  return "minicpm-v";
}

export function buildOcrJobDigest(
  manifest: OcrJobManifest | Record<string, unknown>,
): string {
  return createHash("sha256")
    .update(canonicalJson(manifest), "utf8")
    .digest("hex");
}

export function isValidOcrStateTransition(
  from: OcrJobState,
  to: OcrJobState,
): boolean {
  if (from === to) return true;
  return OCR_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export const f30CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  jobKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  pageCount: z.number().int().min(1).max(10_000),
  confidenceScore: z.number().min(0).max(1).default(0.9),
  hasComplexTables: z.boolean().default(false),
  attachmentMimeType: z.string().min(1).max(128).optional(),
  attachmentSha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
  sourceUrl: z.string().url().max(2048).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f30UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  jobState: z.enum(["queued", "extracting", "completed", "failed"]).optional(),
  status: z.enum(["active", "paused", "archived"]).optional(),
  confidenceScore: z.number().min(0).max(1).optional(),
  hasComplexTables: z.boolean().optional(),
  pageCount: z.number().int().min(1).max(10_000).optional(),
  extractedTextDigest: z.string().max(128).optional(),
  errorReason: z.string().max(1024).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f30DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asJobState(value: string): OcrJobState {
  if (
    value === "queued" ||
    value === "extracting" ||
    value === "completed" ||
    value === "failed"
  ) {
    return value;
  }
  return "queued";
}

export function createF30Handlers(
  runtimeOverrides?: Partial<R29Batch6Runtime>,
) {
  const getRuntime = (): R29Batch6Runtime =>
    getR29Batch6Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const rawLimit = url.searchParams.get("limit");
      const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
      const limit = Number.isFinite(parsedLimit)
        ? Math.max(1, Math.min(200, parsedLimit))
        : 50;
      const requestedTenantId = extractBatch6TenantId(req);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        if (id) {
          const item = await runtime.repos.f30Ocr.findById(tenantId, id);
          if (!item) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "OCR extraction job not found for tenant.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(tenantId);
          return jsonResponse(
            { feature: F30_FEATURE_CODE, tenantId, item },
            200,
          );
        }

        const rows = await runtime.repos.f30Ocr.listByTenant(tenantId, limit);
        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F30_FEATURE_CODE,
            tenantId,
            items: rows,
            count: rows.length,
          },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to query OCR extraction jobs.",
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

      const parsed = f30CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F30 OCR job payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey =
        req.headers.get("idempotency-key")?.trim() || undefined;

      try {
        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F30_ROUTE_KEY,
            idempotencyKey,
          );
          if (existing) {
            return jsonResponse(
              {
                ...asRecord(existing.responseJson),
                idempotentReplay: true,
              },
              existing.responseCode,
            );
          }
        }

        const engineTier = selectOcrEngineTier(
          input.confidenceScore,
          input.hasComplexTables,
        );
        const manifest: OcrJobManifest = {
          jobKey: input.jobKey,
          engineTier,
          pageCount: input.pageCount,
          jobState: "queued",
          confidenceScore: input.confidenceScore,
          hasComplexTables: input.hasComplexTables,
          attachmentMimeType: input.attachmentMimeType,
          attachmentSha256: input.attachmentSha256,
          sourceUrl: input.sourceUrl,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = buildOcrJobDigest(manifest);
        const payloadJson = {
          ...manifest,
          auditChecksum,
        };

        const created = await runtime.repos.f30Ocr.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          jobKey: input.jobKey,
          engineTier,
          pageCount: input.pageCount,
          jobState: "queued",
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F30_EVENT_TYPE,
          source: F30_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            jobKey: created.jobKey,
            engineTier: created.engineTier,
            pageCount: created.pageCount,
            jobState: created.jobState,
            auditChecksum,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F30_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "ocr.create",
          payload: {
            jobKey: created.jobKey,
            engineTier: created.engineTier,
            pageCount: created.pageCount,
            jobState: created.jobState,
            auditChecksum,
          },
        });

        const responseBody = {
          feature: F30_FEATURE_CODE,
          tenantId,
          item: created,
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F30_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: auditChecksum,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responseBody, 201);
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to create OCR extraction job.",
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

      const parsed = f30UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F30 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f30Ocr.findById(tenantId, input.id);
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "OCR extraction job not found for tenant.",
              },
            },
            404,
          );
        }

        const currentState = asJobState(current.jobState);
        const nextState = input.jobState ?? currentState;
        if (!isValidOcrStateTransition(currentState, nextState)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Invalid OCR job state transition: ${currentState} -> ${nextState}.`,
                fromState: currentState,
                toState: nextState,
              },
            },
            409,
          );
        }

        const currentPayload = asRecord(current.payloadJson);
        const nextConfidenceScore =
          input.confidenceScore ??
          (typeof currentPayload.confidenceScore === "number"
            ? currentPayload.confidenceScore
            : 0.9);
        const nextHasComplexTables =
          input.hasComplexTables ??
          (typeof currentPayload.hasComplexTables === "boolean"
            ? currentPayload.hasComplexTables
            : false);
        const nextEngineTier = selectOcrEngineTier(
          nextConfidenceScore,
          nextHasComplexTables,
        );
        const nextPageCount = input.pageCount ?? current.pageCount;

        const manifest: OcrJobManifest = {
          jobKey: current.jobKey,
          engineTier: nextEngineTier,
          pageCount: nextPageCount,
          jobState: nextState,
          confidenceScore: nextConfidenceScore,
          hasComplexTables: nextHasComplexTables,
          attachmentMimeType:
            typeof currentPayload.attachmentMimeType === "string"
              ? currentPayload.attachmentMimeType
              : undefined,
          attachmentSha256:
            typeof currentPayload.attachmentSha256 === "string"
              ? currentPayload.attachmentSha256
              : undefined,
          sourceUrl:
            typeof currentPayload.sourceUrl === "string"
              ? currentPayload.sourceUrl
              : undefined,
          extractedTextDigest:
            input.extractedTextDigest ??
            (typeof currentPayload.extractedTextDigest === "string"
              ? currentPayload.extractedTextDigest
              : undefined),
          errorReason:
            input.errorReason ??
            (typeof currentPayload.errorReason === "string"
              ? currentPayload.errorReason
              : undefined),
          metadata: input.metadata ?? asRecord(currentPayload.metadata),
        };
        const auditChecksum = buildOcrJobDigest(manifest);

        const updated = await runtime.repos.f30Ocr.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            engineTier: nextEngineTier,
            pageCount: nextPageCount,
            jobState: nextState,
            status: input.status ?? current.status,
            payloadJson: {
              ...currentPayload,
              ...manifest,
              auditChecksum,
            },
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        if (!updated) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: "Optimistic lock conflict: expectedVersion mismatch.",
              },
            },
            409,
          );
        }

        const event = buildCloudEventEnvelope({
          type: F30_EVENT_TYPE,
          source: F30_ROUTE_KEY,
          tenantId,
          subject: updated.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: updated.id,
            jobKey: updated.jobKey,
            engineTier: updated.engineTier,
            pageCount: updated.pageCount,
            fromState: currentState,
            jobState: updated.jobState,
            auditChecksum,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F30_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "ocr.update",
          payload: {
            jobKey: updated.jobKey,
            fromState: currentState,
            toState: updated.jobState,
            engineTier: updated.engineTier,
            pageCount: updated.pageCount,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F30_FEATURE_CODE, tenantId, item: updated, event },
          200,
        );
      } catch (error) {
        if (error instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "OPTIMISTIC_LOCK_CONFLICT",
                message: error.message,
              },
            },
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
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to update OCR extraction job.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      let id = url.searchParams.get("id")?.trim() || "";
      let requestedTenantId = extractBatch6TenantId(req);

      if (!id || !requestedTenantId) {
        try {
          const rawBody = await req.json();
          const parsed = f30DeleteSchema.safeParse(rawBody);
          if (parsed.success) {
            id = id || parsed.data.id;
            requestedTenantId = requestedTenantId || parsed.data.workspaceId;
          }
        } catch {
          // Query parameters are the primary DELETE input; ignore empty/non-JSON bodies.
        }
      }

      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const validated = f30DeleteSchema.safeParse({
        workspaceId: auth.principal.tenantId,
        id,
      });
      if (!validated.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Parameter 'id' is required.",
              issues: validated.error.issues,
            },
          },
          400,
        );
      }

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f30Ocr.deleteById(
          tenantId,
          validated.data.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "OCR extraction job not found for tenant.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F30_FEATURE_CODE,
          entityId: validated.data.id,
          actorId: auth.principal.actorId,
          action: "ocr.delete",
          payload: { id: validated.data.id },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          { feature: F30_FEATURE_CODE, deleted: true, id: validated.data.id },
          200,
        );
      } catch (error) {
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
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete OCR extraction job.",
            },
          },
          500,
        );
      }
    },
  };
}
