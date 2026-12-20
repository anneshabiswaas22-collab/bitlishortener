import { createHash } from "node:crypto";
import { z } from "zod";
import type { R29Batch4Runtime } from "@/lib/r29/batch4/composition-root";
import type { F19ImporterJobRow } from "@/lib/r29/batch4/prisma-repositories";
import { EntityNotFoundError } from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  canonicalJson,
  sha256Canonical,
  type CloudEventEnvelope,
} from "@/lib/r29/shared/resilience";

export const F19_FEATURE_CODE = "R29-F19";
export const F19_ROUTE_KEY =
  "/api/v2/bitlishortener/zero-friction-importer-interactive-templates";
export const F19_EVENT_TYPE =
  "com.meridian.r29.zero_friction_importer_interactive_templates.v1";

export const F19_PROVIDERS = [
  "bitly",
  "rebrandly",
  "dub",
  "csv",
  "json",
] as const;
export type F19SourceProvider = (typeof F19_PROVIDERS)[number];

export const F19_TEMPLATE_SLUGS = [
  "saas-launch",
  "creator-bio",
  "ecommerce-promo",
  "agency-client",
  "support-hub",
] as const;
export type F19TemplateSlug = (typeof F19_TEMPLATE_SLUGS)[number];

export const F19_JOB_STATUSES = [
  "queued",
  "running",
  "completed",
  "partial_failed",
  "rolled_back",
] as const;
export type F19JobStatus = (typeof F19_JOB_STATUSES)[number];

export const f19ImportRowSchema = z.object({
  url: z.string().min(1).max(2048),
  slug: z.string().min(1).max(128).optional(),
  title: z.string().max(256).optional(),
  tags: z.array(z.string().min(1).max(64)).max(20).optional(),
  domain: z.string().min(1).max(253).optional(),
});

export type F19ImportRowInput = z.infer<typeof f19ImportRowSchema>;

export const f19CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  sourceProvider: z.enum(F19_PROVIDERS),
  templateSlug: z.enum(F19_TEMPLATE_SLUGS).default("saas-launch"),
  rows: z.array(f19ImportRowSchema).max(1000).default([]),
  applyTemplateDefaults: z.boolean().default(true),
  dryRun: z.boolean().default(false),
  status: z.enum(F19_JOB_STATUSES).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F19CreateInput = z.infer<typeof f19CreateSchema>;

export const f19PatchSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(F19_JOB_STATUSES).optional(),
  templateSlug: z.enum(F19_TEMPLATE_SLUGS).optional(),
  importedCount: z.number().int().min(0).optional(),
  failedCount: z.number().int().min(0).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F19PatchInput = z.infer<typeof f19PatchSchema>;

export interface StarterLinkConfig {
  slug: string;
  url: string;
  title: string;
  tags: readonly string[];
}

export interface InteractiveTemplateConfig {
  slug: F19TemplateSlug;
  name: string;
  description: string;
  defaultTags: readonly string[];
  starterLinks: readonly StarterLinkConfig[];
}

const INTERACTIVE_TEMPLATES: Record<
  F19TemplateSlug,
  InteractiveTemplateConfig
> = {
  "saas-launch": {
    slug: "saas-launch",
    name: "SaaS Product Launch",
    description:
      "Prebuilt launch kit for docs, pricing, interactive demo, and changelog tracking.",
    defaultTags: ["launch", "saas", "growth"],
    starterLinks: [
      {
        slug: "docs",
        url: "https://example.com/docs",
        title: "Product Documentation",
        tags: ["launch", "docs"],
      },
      {
        slug: "pricing",
        url: "https://example.com/pricing",
        title: "Pricing Plans",
        tags: ["launch", "conversion"],
      },
      {
        slug: "demo",
        url: "https://example.com/demo",
        title: "Book a Live Demo",
        tags: ["launch", "sales"],
      },
      {
        slug: "changelog",
        url: "https://example.com/changelog",
        title: "Release Notes",
        tags: ["launch", "product"],
      },
    ],
  },
  "creator-bio": {
    slug: "creator-bio",
    name: "Creator Link-in-Bio",
    description:
      "Starter bio hub for social channels, newsletter signups, merch, and sponsor kits.",
    defaultTags: ["creator", "social", "bio"],
    starterLinks: [
      {
        slug: "youtube",
        url: "https://example.com/youtube",
        title: "YouTube Channel",
        tags: ["creator", "video"],
      },
      {
        slug: "newsletter",
        url: "https://example.com/newsletter",
        title: "Weekly Newsletter",
        tags: ["creator", "email"],
      },
      {
        slug: "merch",
        url: "https://example.com/merch",
        title: "Official Merch Store",
        tags: ["creator", "commerce"],
      },
      {
        slug: "sponsors",
        url: "https://example.com/sponsors",
        title: "Sponsorship Media Kit",
        tags: ["creator", "partnerships"],
      },
    ],
  },
  "ecommerce-promo": {
    slug: "ecommerce-promo",
    name: "E-Commerce Promo Campaign",
    description:
      "High-converting storefront links for flash sales, seasonal drops, and bundles.",
    defaultTags: ["ecommerce", "promo", "campaign"],
    starterLinks: [
      {
        slug: "flash-sale",
        url: "https://example.com/sale",
        title: "48-Hour Flash Sale",
        tags: ["ecommerce", "promo"],
      },
      {
        slug: "new-arrivals",
        url: "https://example.com/new-arrivals",
        title: "New Season Arrivals",
        tags: ["ecommerce", "catalog"],
      },
      {
        slug: "bundle",
        url: "https://example.com/bundles",
        title: "Starter Bundles",
        tags: ["ecommerce", "upsell"],
      },
      {
        slug: "returns",
        url: "https://example.com/returns",
        title: "Easy Returns Portal",
        tags: ["ecommerce", "support"],
      },
    ],
  },
  "agency-client": {
    slug: "agency-client",
    name: "Agency Client Workspace",
    description:
      "Multi-campaign client onboarding set with UTM governance and reporting links.",
    defaultTags: ["agency", "client", "utm"],
    starterLinks: [
      {
        slug: "client-brief",
        url: "https://example.com/brief",
        title: "Campaign Brief",
        tags: ["agency", "onboarding"],
      },
      {
        slug: "reporting",
        url: "https://example.com/reporting",
        title: "Live Performance Dashboard",
        tags: ["agency", "analytics"],
      },
      {
        slug: "utm-guide",
        url: "https://example.com/utm-guide",
        title: "UTM Naming Standards",
        tags: ["agency", "utm"],
      },
      {
        slug: "assets",
        url: "https://example.com/assets",
        title: "Approved Creative Assets",
        tags: ["agency", "creative"],
      },
    ],
  },
  "support-hub": {
    slug: "support-hub",
    name: "Customer Support Hub",
    description:
      "Self-service customer experience links for help center, status, and ticketing.",
    defaultTags: ["support", "docs", "cx"],
    starterLinks: [
      {
        slug: "help-center",
        url: "https://example.com/help",
        title: "Help Center",
        tags: ["support", "docs"],
      },
      {
        slug: "status",
        url: "https://example.com/status",
        title: "System Status Page",
        tags: ["support", "uptime"],
      },
      {
        slug: "ticket",
        url: "https://example.com/support/new",
        title: "Open a Support Ticket",
        tags: ["support", "triage"],
      },
      {
        slug: "community",
        url: "https://example.com/community",
        title: "Community Forum",
        tags: ["support", "community"],
      },
    ],
  },
};

export function getInteractiveTemplate(
  slug: F19TemplateSlug,
): InteractiveTemplateConfig {
  return INTERACTIVE_TEMPLATES[slug];
}

export function listInteractiveTemplates(): InteractiveTemplateConfig[] {
  return F19_TEMPLATE_SLUGS.map((slug) => INTERACTIVE_TEMPLATES[slug]);
}

const VALID_JOB_STATUS_TRANSITIONS: Record<
  F19JobStatus,
  readonly F19JobStatus[]
> = {
  queued: ["running", "rolled_back"],
  running: ["completed", "partial_failed", "rolled_back"],
  completed: ["rolled_back"],
  partial_failed: ["running", "rolled_back"],
  rolled_back: [],
};

export function isValidJobStatusTransition(
  currentStatus: string,
  nextStatus: F19JobStatus,
): boolean {
  if (currentStatus === nextStatus) {
    return true;
  }
  const allowed =
    VALID_JOB_STATUS_TRANSITIONS[currentStatus as F19JobStatus] ?? [];
  return allowed.includes(nextStatus);
}

export function sanitizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);
}

export function validateAllowedHttpUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string | null;
  error: string | null;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      valid: false,
      normalizedUrl: null,
      error: "Invalid URL format.",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      normalizedUrl: null,
      error: `Disallowed URL protocol: ${parsed.protocol} (only http/https permitted).`,
    };
  }

  if (!parsed.hostname) {
    return {
      valid: false,
      normalizedUrl: null,
      error: "URL must include a valid hostname.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: null,
      error: "URL must not contain embedded credentials.",
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    error: null,
  };
}

export interface ValidatedImportRow {
  index: number;
  url: string;
  slug: string;
  domain: string | null;
  title: string | null;
  tags: string[];
}

export interface FailedImportRow {
  index: number;
  url: string;
  rawSlug: string | null;
  errors: string[];
}

export interface ImportValidationResult {
  validRows: ValidatedImportRow[];
  failedRows: FailedImportRow[];
  importedCount: number;
  failedCount: number;
  duplicateKeys: string[];
}

export function validateImportRows(
  rows: readonly F19ImportRowInput[],
  defaultTags: readonly string[] = [],
): ImportValidationResult {
  const validRows: ValidatedImportRow[] = [];
  const failedRows: FailedImportRow[] = [];
  const duplicateKeys: string[] = [];
  const seenKeys: Record<string, boolean> = Object.create(null) as Record<
    string,
    boolean
  >;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const errors: string[] = [];

    const urlCheck = validateAllowedHttpUrl(row.url);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      errors.push(urlCheck.error ?? "Invalid destination URL.");
    }

    const rawSlugSource =
      row.slug !== undefined
        ? row.slug
        : row.title && row.title.trim().length > 0
          ? row.title
          : `link-${index + 1}`;
    const cleanedSlug = sanitizeSlug(rawSlugSource);
    if (!cleanedSlug) {
      errors.push("Slug contains no valid alphanumeric characters.");
    }

    const normalizedDomain = row.domain
      ? row.domain.trim().toLowerCase()
      : null;
    if (
      normalizedDomain &&
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
        normalizedDomain,
      )
    ) {
      errors.push(`Invalid custom domain: ${normalizedDomain}`);
    }

    const compositeKey = `${normalizedDomain ?? "default"}:${cleanedSlug}`;
    if (cleanedSlug) {
      if (seenKeys[compositeKey]) {
        errors.push(`Duplicate key detected: ${compositeKey}`);
        if (!duplicateKeys.includes(compositeKey)) {
          duplicateKeys.push(compositeKey);
        }
      } else {
        seenKeys[compositeKey] = true;
      }
    }

    if (errors.length > 0 || !urlCheck.normalizedUrl) {
      failedRows.push({
        index,
        url: row.url,
        rawSlug: row.slug ?? null,
        errors,
      });
      continue;
    }

    const mergedTags = Array.from(
      new Set([
        ...defaultTags,
        ...(row.tags ?? []).map((tag) => sanitizeSlug(tag)).filter(Boolean),
      ]),
    );

    validRows.push({
      index,
      url: urlCheck.normalizedUrl,
      slug: cleanedSlug,
      domain: normalizedDomain,
      title: row.title?.trim() || null,
      tags: mergedTags,
    });
  }

  return {
    validRows,
    failedRows,
    importedCount: validRows.length,
    failedCount: failedRows.length,
    duplicateKeys,
  };
}

export function computeImportManifestChecksum(params: {
  tenantId: string;
  sourceProvider: F19SourceProvider;
  templateSlug: F19TemplateSlug;
  validRows: readonly ValidatedImportRow[];
  failedRows: readonly FailedImportRow[];
}): string {
  const canonicalPayload = canonicalJson({
    tenantId: params.tenantId,
    sourceProvider: params.sourceProvider,
    templateSlug: params.templateSlug,
    validRows: params.validRows.map((row) => ({
      slug: row.slug,
      url: row.url,
      domain: row.domain,
      title: row.title,
      tags: [...row.tags].sort(),
    })),
    failedRows: params.failedRows.map((row) => ({
      index: row.index,
      url: row.url,
      errors: [...row.errors].sort(),
    })),
  });

  return createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
}

export class F19ServiceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "F19ServiceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ListImporterJobsResult {
  feature: typeof F19_FEATURE_CODE;
  tenantId: string;
  items: F19ImporterJobRow[];
  count: number;
  templates: InteractiveTemplateConfig[];
}

export async function listImporterJobs(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  limit?: number;
}): Promise<ListImporterJobsResult> {
  const rows = await params.runtime.repos.f19Importer.listByTenant(
    params.tenantId,
    params.limit,
  );
  return {
    feature: F19_FEATURE_CODE,
    tenantId: params.tenantId,
    items: rows,
    count: rows.length,
    templates: listInteractiveTemplates(),
  };
}

export interface CreateImporterJobPayload {
  feature: typeof F19_FEATURE_CODE;
  item: F19ImporterJobRow;
  template: InteractiveTemplateConfig;
  validation: {
    importedCount: number;
    failedCount: number;
    duplicateKeys: string[];
    failedRows: FailedImportRow[];
  };
  manifestChecksum: string;
  event: CloudEventEnvelope<{
    id: string;
    sourceProvider: string;
    templateSlug: string;
    status: string;
    importedCount: number;
    failedCount: number;
    manifestChecksum: string;
  }>;
  idempotentReplay?: boolean;
}

export async function createImporterJob(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  actorId: string;
  input: F19CreateInput;
  idempotencyKey: string | null;
}): Promise<{ status: number; body: CreateImporterJobPayload }> {
  const { runtime, tenantId, actorId, input, idempotencyKey } = params;
  const requestHash = sha256Canonical(input);

  if (idempotencyKey) {
    const existing = await runtime.repos.idempotency.find(
      tenantId,
      F19_ROUTE_KEY,
      idempotencyKey,
    );
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new F19ServiceError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency-Key already used with a different payload.",
        );
      }
      return {
        status: existing.responseCode,
        body: {
          ...(existing.responseJson as CreateImporterJobPayload),
          idempotentReplay: true,
        },
      };
    }
  }

  const template = getInteractiveTemplate(input.templateSlug);
  const rowsToImport: F19ImportRowInput[] =
    input.rows.length > 0
      ? input.rows
      : input.applyTemplateDefaults
        ? template.starterLinks.map((link) => ({
            url: link.url,
            slug: link.slug,
            title: link.title,
            tags: [...link.tags],
          }))
        : [];

  const validation = validateImportRows(
    rowsToImport,
    input.applyTemplateDefaults ? template.defaultTags : [],
  );

  const manifestChecksum = computeImportManifestChecksum({
    tenantId,
    sourceProvider: input.sourceProvider,
    templateSlug: input.templateSlug,
    validRows: validation.validRows,
    failedRows: validation.failedRows,
  });

  const resolvedStatus: F19JobStatus =
    input.status ??
    (input.dryRun
      ? "queued"
      : validation.failedCount > 0
        ? "partial_failed"
        : "completed");

  const auditChecksum = sha256Canonical({
    tenantId,
    sourceProvider: input.sourceProvider,
    templateSlug: input.templateSlug,
    status: resolvedStatus,
    importedCount: validation.importedCount,
    failedCount: validation.failedCount,
    manifestChecksum,
  });

  const created: F19ImporterJobRow = await runtime.repos.f19Importer.create({
    tenantId,
    idempotencyKey,
    sourceProvider: input.sourceProvider,
    templateSlug: input.templateSlug,
    importedCount: validation.importedCount,
    failedCount: validation.failedCount,
    status: resolvedStatus,
    payloadJson: {
      dryRun: input.dryRun,
      applyTemplateDefaults: input.applyTemplateDefaults,
      manifestChecksum,
      template: {
        slug: template.slug,
        name: template.name,
        defaultTags: [...template.defaultTags],
      },
      validRows: validation.validRows,
      failedRows: validation.failedRows,
      duplicateKeys: validation.duplicateKeys,
      metadata: input.metadata ?? {},
    },
    auditChecksum,
    createdBy: actorId,
    updatedBy: actorId,
  });

  const event = buildCloudEventEnvelope({
    type: F19_EVENT_TYPE,
    source: F19_ROUTE_KEY,
    subject: created.id,
    tenantId,
    data: {
      id: created.id,
      sourceProvider: created.sourceProvider,
      templateSlug: created.templateSlug,
      status: created.status,
      importedCount: created.importedCount,
      failedCount: created.failedCount,
      manifestChecksum,
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F19_FEATURE_CODE,
    action: "CREATE_IMPORTER_JOB",
    actorId,
    entityId: created.id,
    payload: {
      sourceProvider: created.sourceProvider,
      templateSlug: created.templateSlug,
      status: created.status,
      importedCount: created.importedCount,
      failedCount: created.failedCount,
      manifestChecksum,
    },
  });

  const responsePayload: CreateImporterJobPayload = {
    feature: F19_FEATURE_CODE,
    item: created,
    template,
    validation: {
      importedCount: validation.importedCount,
      failedCount: validation.failedCount,
      duplicateKeys: validation.duplicateKeys,
      failedRows: validation.failedRows,
    },
    manifestChecksum,
    event,
  };

  if (idempotencyKey) {
    await runtime.repos.idempotency.save({
      tenantId,
      routeKey: F19_ROUTE_KEY,
      idempKey: idempotencyKey,
      requestHash,
      responseCode: 201,
      responseJson: responsePayload,
    });
  }

  return { status: 201, body: responsePayload };
}

export interface UpdateImporterJobResult {
  feature: typeof F19_FEATURE_CODE;
  item: F19ImporterJobRow;
  event: CloudEventEnvelope<{
    id: string;
    status: string;
    templateSlug: string;
    importedCount: number;
    failedCount: number;
    version: number;
  }>;
}

export async function updateImporterJob(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  actorId: string;
  input: F19PatchInput;
}): Promise<UpdateImporterJobResult> {
  const { runtime, tenantId, actorId, input } = params;

  const existing = await runtime.repos.f19Importer.findById(tenantId, input.id);
  if (!existing) {
    throw new EntityNotFoundError("Importer job record not found.");
  }

  if (
    input.status &&
    !isValidJobStatusTransition(existing.status, input.status)
  ) {
    throw new F19ServiceError(
      422,
      "INVALID_STATE_TRANSITION",
      `Cannot transition importer job status from ${existing.status} to ${input.status}.`,
    );
  }

  const nextStatus = input.status ?? existing.status;
  const nextTemplateSlug = input.templateSlug ?? existing.templateSlug;
  const nextImportedCount = input.importedCount ?? existing.importedCount;
  const nextFailedCount = input.failedCount ?? existing.failedCount;
  const existingPayload =
    existing.payloadJson && typeof existing.payloadJson === "object"
      ? (existing.payloadJson as Record<string, unknown>)
      : {};

  const nextPayloadJson =
    input.metadata !== undefined
      ? {
          ...existingPayload,
          metadata: input.metadata,
        }
      : existingPayload;

  const updated = await runtime.repos.f19Importer.updateOptimistic({
    tenantId,
    id: input.id,
    expectedVersion: input.expectedVersion,
    data: {
      status: nextStatus,
      templateSlug: nextTemplateSlug,
      importedCount: nextImportedCount,
      failedCount: nextFailedCount,
      payloadJson: nextPayloadJson,
      updatedBy: actorId,
      auditChecksum: sha256Canonical({
        id: input.id,
        status: nextStatus,
        templateSlug: nextTemplateSlug,
        importedCount: nextImportedCount,
        failedCount: nextFailedCount,
        version: input.expectedVersion + 1,
      }),
    },
  });

  const event = buildCloudEventEnvelope({
    type: F19_EVENT_TYPE,
    source: F19_ROUTE_KEY,
    subject: updated.id,
    tenantId,
    data: {
      id: updated.id,
      status: updated.status,
      templateSlug: updated.templateSlug,
      importedCount: updated.importedCount,
      failedCount: updated.failedCount,
      version: updated.version,
    },
    signingSecret: runtime.signingSecret,
  });

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F19_FEATURE_CODE,
    action: "UPDATE_IMPORTER_JOB",
    actorId,
    entityId: updated.id,
    payload: {
      previousStatus: existing.status,
      status: updated.status,
      templateSlug: updated.templateSlug,
      importedCount: updated.importedCount,
      failedCount: updated.failedCount,
      version: updated.version,
    },
  });

  return {
    feature: F19_FEATURE_CODE,
    item: updated,
    event,
  };
}

export interface DeleteImporterJobResult {
  feature: typeof F19_FEATURE_CODE;
  deleted: true;
  id: string;
}

export async function deleteImporterJob(params: {
  runtime: R29Batch4Runtime;
  tenantId: string;
  actorId: string;
  id: string;
}): Promise<DeleteImporterJobResult> {
  const { runtime, tenantId, actorId, id } = params;

  const deleted = await runtime.repos.f19Importer.deleteById(tenantId, id);
  if (!deleted) {
    throw new EntityNotFoundError("Importer job record not found.");
  }

  await runtime.repos.auditLedger.append({
    tenantId,
    featureCode: F19_FEATURE_CODE,
    action: "DELETE_IMPORTER_JOB",
    actorId,
    entityId: id,
    payload: { deleted: true },
  });

  return {
    feature: F19_FEATURE_CODE,
    deleted: true,
    id,
  };
}
