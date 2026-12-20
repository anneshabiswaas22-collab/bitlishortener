import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch5Request,
  extractBatch5TenantId,
  getR29Batch5Runtime,
  type R29Batch5Runtime,
} from "@/lib/r29/batch5/composition-root";
import type { F24PdfExportRow } from "@/lib/r29/batch5/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F24_FEATURE_CODE = "R29-F24";
export const F24_ROUTE_KEY =
  "/api/v2/bitlishortener/r01-deterministic-pdf-branded-report-export";
export const F24_EVENT_TYPE =
  "com.meridian.r29.r01_deterministic_pdf_branded_report_export.v1";

export type PdfTemplateName =
  | "executive_summary"
  | "attribution_audit"
  | "partner_payout"
  | "sla_compliance";

export type PdfRenderState = "queued" | "rendering" | "completed" | "failed";

export const f24CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  reportSlug: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  templateName: z.enum([
    "executive_summary",
    "attribution_audit",
    "partner_payout",
    "sla_compliance",
  ]),
  brandColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  sections: z.array(z.string().min(1).max(64)).max(32).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f24UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  renderState: z
    .enum(["queued", "rendering", "completed", "failed"])
    .optional(),
  status: z.string().min(1).max(64).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface DeterministicPdfManifest {
  tenantId: string;
  reportSlug: string;
  templateName: PdfTemplateName;
  brandColor: string;
  sections: string[];
  metadata: Record<string, unknown>;
}

const DEFAULT_BRAND_COLOR = "#0f172a";

const RENDER_STATE_TRANSITIONS: Record<
  PdfRenderState,
  readonly PdfRenderState[]
> = {
  queued: ["rendering"],
  rendering: ["completed", "failed"],
  completed: [],
  failed: ["queued"],
};

export function isValidRenderTransition(from: string, to: string): boolean {
  if (from === to) {
    return (
      from === "queued" ||
      from === "rendering" ||
      from === "completed" ||
      from === "failed"
    );
  }
  const allowed = RENDER_STATE_TRANSITIONS[from as PdfRenderState];
  if (!allowed) {
    return false;
  }
  return allowed.includes(to as PdfRenderState);
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function buildCanonicalPdfManifest(params: {
  tenantId: string;
  reportSlug: string;
  templateName: PdfTemplateName;
  brandColor?: string;
  sections?: string[];
  metadata?: Record<string, unknown>;
}): DeterministicPdfManifest {
  const normalizedSections = [...(params.sections ?? [])]
    .map((section) => section.trim())
    .filter((section) => section.length > 0)
    .sort();
  return {
    tenantId: params.tenantId,
    reportSlug: params.reportSlug,
    templateName: params.templateName,
    brandColor: (params.brandColor ?? DEFAULT_BRAND_COLOR).toLowerCase(),
    sections: normalizedSections,
    metadata: (canonicalizeValue(params.metadata ?? {}) ?? {}) as Record<
      string,
      unknown
    >,
  };
}

export function computeDeterministicPdfDigest(
  manifest: DeterministicPdfManifest,
): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(manifest));
  return createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}

function serializePdfExportRow(row: F24PdfExportRow) {
  const payload =
    row.payloadJson && typeof row.payloadJson === "object"
      ? (row.payloadJson as Record<string, unknown>)
      : {};
  const manifest =
    payload.manifest && typeof payload.manifest === "object"
      ? (payload.manifest as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    tenantId: row.tenantId,
    reportSlug: row.reportSlug,
    templateName: row.templateName,
    renderState: row.renderState,
    contentSha256: row.contentSha256,
    status: row.status,
    brandColor:
      typeof manifest.brandColor === "string"
        ? manifest.brandColor
        : DEFAULT_BRAND_COLOR,
    sections: Array.isArray(manifest.sections) ? manifest.sections : [],
    metadata:
      manifest.metadata && typeof manifest.metadata === "object"
        ? (manifest.metadata as Record<string, unknown>)
        : {},
    version: row.version,
    auditChecksum: row.auditChecksum,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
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

export function createF24Handlers(
  getRuntime: () => R29Batch5Runtime = getR29Batch5Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f24Pdf.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F24_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items: rows.map(serializePdfExportRow),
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
                error instanceof Error
                  ? error.message
                  : "Failed to list PDF export jobs.",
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

      const parsed = f24CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F24 PDF export payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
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
            F24_ROUTE_KEY,
            idempotencyKey,
          );
          if (existing) {
            return jsonResponse(
              {
                ...(existing.responseJson as Record<string, unknown>),
                idempotentReplay: true,
              },
              existing.responseCode,
            );
          }
        }

        const manifest = buildCanonicalPdfManifest({
          tenantId,
          reportSlug: input.reportSlug,
          templateName: input.templateName,
          brandColor: input.brandColor,
          sections: input.sections,
          metadata: input.metadata,
        });
        const contentSha256 = computeDeterministicPdfDigest(manifest);
        const renderState: PdfRenderState = "queued";
        const status = "active";

        const payloadJson = {
          manifest,
          contentSha256,
          deterministicFormat: "pdf/a-2b",
        };
        const auditChecksum = sha256Canonical({
          feature: F24_FEATURE_CODE,
          tenantId,
          reportSlug: input.reportSlug,
          templateName: input.templateName,
          renderState,
          contentSha256,
        });

        const created = await runtime.repos.f24Pdf.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          reportSlug: input.reportSlug,
          templateName: input.templateName,
          renderState,
          contentSha256,
          status,
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F24_EVENT_TYPE,
          source: F24_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            reportSlug: created.reportSlug,
            templateName: created.templateName,
            renderState: created.renderState,
            contentSha256: created.contentSha256,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F24_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "pdf_export.queue",
          payload: {
            reportSlug: created.reportSlug,
            templateName: created.templateName,
            renderState: created.renderState,
            contentSha256: created.contentSha256,
          },
        });

        const responseBody = {
          feature: F24_FEATURE_CODE,
          tenantId,
          item: serializePdfExportRow(created),
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F24_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: sha256Canonical({
              reportSlug: input.reportSlug,
              templateName: input.templateName,
              contentSha256,
            }),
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
                  : "Failed to queue PDF export job.",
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

      const parsed = f24UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F24 PDF export update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f24Pdf.findById(tenantId, input.id);
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "PDF export job not found for tenant.",
              },
            },
            404,
          );
        }

        const nextRenderState = input.renderState ?? current.renderState;
        if (!isValidRenderTransition(current.renderState, nextRenderState)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_STATE_TRANSITION",
                message: `Cannot transition renderState from '${current.renderState}' to '${nextRenderState}'.`,
              },
            },
            409,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const currentManifest =
          currentPayload.manifest && typeof currentPayload.manifest === "object"
            ? (currentPayload.manifest as Record<string, unknown>)
            : {};

        const nextManifest = buildCanonicalPdfManifest({
          tenantId,
          reportSlug: current.reportSlug,
          templateName: current.templateName as PdfTemplateName,
          brandColor:
            typeof currentManifest.brandColor === "string"
              ? currentManifest.brandColor
              : undefined,
          sections: Array.isArray(currentManifest.sections)
            ? currentManifest.sections.filter(
                (entry): entry is string => typeof entry === "string",
              )
            : undefined,
          metadata:
            input.metadata ??
            (currentManifest.metadata &&
            typeof currentManifest.metadata === "object"
              ? (currentManifest.metadata as Record<string, unknown>)
              : {}),
        });
        const nextContentSha256 = computeDeterministicPdfDigest(nextManifest);
        const nextStatus = input.status ?? current.status;
        const nextPayload = {
          ...currentPayload,
          manifest: nextManifest,
          contentSha256: nextContentSha256,
        };

        const nextAuditChecksum = sha256Canonical({
          feature: F24_FEATURE_CODE,
          tenantId,
          reportSlug: current.reportSlug,
          templateName: current.templateName,
          renderState: nextRenderState,
          status: nextStatus,
          contentSha256: nextContentSha256,
        });

        const updated = await runtime.repos.f24Pdf.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            renderState: nextRenderState,
            contentSha256: nextContentSha256,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum: nextAuditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F24_EVENT_TYPE,
          source: F24_ROUTE_KEY,
          tenantId,
          subject: updated.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: updated.id,
            reportSlug: updated.reportSlug,
            templateName: updated.templateName,
            renderState: updated.renderState,
            contentSha256: updated.contentSha256,
            status: updated.status,
            version: updated.version,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F24_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action:
            nextRenderState !== current.renderState
              ? `pdf_export.${nextRenderState}`
              : "pdf_export.update",
          payload: {
            reportSlug: updated.reportSlug,
            renderState: updated.renderState,
            contentSha256: updated.contentSha256,
            status: updated.status,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F24_FEATURE_CODE,
            tenantId,
            item: serializePdfExportRow(updated),
            event,
          },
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
                  : "Failed to update PDF export job.",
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
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;
      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Query parameter 'id' is required.",
            },
          },
          400,
        );
      }

      try {
        await runtime.repos.f24Pdf.deleteById(auth.principal.tenantId, id);
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F24_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "pdf_export.delete",
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F24_FEATURE_CODE, deleted: true, id },
          200,
        );
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete PDF export job.",
            },
          },
          500,
        );
      }
    },
  };
}
