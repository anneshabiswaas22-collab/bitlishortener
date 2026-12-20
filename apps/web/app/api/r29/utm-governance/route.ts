import { z } from "zod";
import {
  authorizeBatch13Request,
  extractBatch13TenantId,
  getR29Batch13Runtime,
  type R29Batch13Runtime,
} from "@/lib/r29/batch13/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";
import {
  computeUtmCleanRate,
  normalizeAndValidateUtm,
} from "@/lib/r29/utm-governance/service";

const FEATURE_CODE = "R29-F63" as const;

const createUtmGovernanceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  policyKey: z.string().min(1).max(128),
  allowedSources: z.array(z.string().min(1)).min(1),
  lowercaseForce: z.boolean().default(true),
  rawSource: z.string().optional(),
  rawMedium: z.string().optional(),
  rawCampaign: z.string().optional(),
  totalLinks: z.number().int().min(0).default(0),
  compliantLinks: z.number().int().min(0).default(0),
  status: z.string().min(1).max(64).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const patchUtmGovernanceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  policyKey: z.string().min(1).max(128).optional(),
  allowedSources: z.array(z.string().min(1)).min(1).optional(),
  lowercaseForce: z.boolean().optional(),
  rawSource: z.string().optional(),
  rawMedium: z.string().optional(),
  rawCampaign: z.string().optional(),
  totalLinks: z.number().int().min(0).optional(),
  compliantLinks: z.number().int().min(0).optional(),
  status: z.string().min(1).max(64).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const deleteUtmGovernanceSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  tenantId: z.string().min(1).optional(),
  id: z.string().min(1),
});

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

async function readJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data: unknown = await req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
        400,
      ),
    };
  }
}

function parseAllowedSourcesCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export interface F63Handlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF63Handlers(
  runtimeProvider: () => R29Batch13Runtime = () => getR29Batch13Runtime(),
): F63Handlers {
  const GET = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const requestedTenantId = extractBatch13TenantId(req);

    const auth = await authorizeBatch13Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const id = url.searchParams.get("id")?.trim();
    if (id) {
      const item = await runtime.repos.f63UtmGovernance.findById(
        auth.principal.tenantId,
        id,
      );
      if (!item) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "UTM policy not found." } },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item }, 200);
    }

    const limitRaw = url.searchParams.get("limit");
    const limit =
      limitRaw && Number.isFinite(Number(limitRaw))
        ? Math.min(Math.max(Math.trunc(Number(limitRaw)), 1), 100)
        : 50;

    const items = await runtime.repos.f63UtmGovernance.listByTenant(
      auth.principal.tenantId,
      limit,
    );
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  };

  const POST = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = createUtmGovernanceSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid UTM governance payload.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch13TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch13Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const idempKey = req.headers.get("idempotency-key")?.trim() || null;
    const requestHash = sha256Canonical({
      tenantId,
      body: parsed.data,
    });

    if (idempKey) {
      const existingIdemp = await runtime.repos.idempotency.find(
        tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (existingIdemp) {
        if (existingIdemp.requestHash !== requestHash) {
          return jsonResponse(
            {
              error: {
                code: "IDEMPOTENCY_CONFLICT",
                message:
                  "Idempotency-Key was already used with a different request payload.",
              },
            },
            409,
          );
        }
        return jsonResponse(
          existingIdemp.responseJson,
          existingIdemp.responseCode,
          { "X-Idempotency-Replay": "true" },
        );
      }
    }

    const sampleRawSource =
      parsed.data.rawSource ?? parsed.data.allowedSources[0] ?? "";
    const validation = normalizeAndValidateUtm({
      rawSource: sampleRawSource,
      rawMedium: parsed.data.rawMedium,
      rawCampaign: parsed.data.rawCampaign,
      allowedSources: parsed.data.allowedSources,
      lowercaseForce: parsed.data.lowercaseForce,
    });

    if (!validation.valid) {
      return jsonResponse(
        {
          feature: FEATURE_CODE,
          error: {
            code: "UTM_SOURCE_DISALLOWED",
            message: validation.reason ?? "Disallowed utm_source value.",
          },
          validation,
        },
        422,
      );
    }

    const cleanRatePct = computeUtmCleanRate({
      totalLinks: parsed.data.totalLinks,
      compliantLinks: parsed.data.compliantLinks,
    });

    const normalizedAllowedSources = parsed.data.allowedSources.map(
      (source) => {
        const trimmed = source.trim().replace(/\s+/g, "_");
        return parsed.data.lowercaseForce ? trimmed.toLowerCase() : trimmed;
      },
    );

    const payloadJson: Record<string, unknown> = {
      validation,
      totalLinks: parsed.data.totalLinks,
      compliantLinks: parsed.data.compliantLinks,
      metadata: parsed.data.metadata ?? {},
    };

    const auditChecksum = sha256Canonical({
      tenantId,
      policyKey: parsed.data.policyKey,
      allowedSources: normalizedAllowedSources,
      lowercaseForce: parsed.data.lowercaseForce,
      cleanRatePct,
      status: parsed.data.status,
      payloadJson,
    });

    const created = await runtime.repos.f63UtmGovernance.create({
      tenantId,
      idempotencyKey: idempKey,
      policyKey: parsed.data.policyKey,
      allowedSources: normalizedAllowedSources.join(","),
      lowercaseForce: parsed.data.lowercaseForce,
      cleanRatePct,
      status: parsed.data.status,
      payloadJson,
      auditChecksum,
      version: 1,
      createdBy: actorId,
      updatedBy: actorId,
    });

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId,
      action: "create",
      amountCents: 0,
      payload: {
        policyKey: created.policyKey,
        cleanRatePct: created.cleanRatePct,
        status: created.status,
        validation,
      },
    });

    const responseBody = {
      feature: FEATURE_CODE,
      item: created,
      validation,
    };

    if (idempKey) {
      await runtime.repos.idempotency.save({
        tenantId,
        routeKey: FEATURE_CODE,
        idempKey,
        requestHash,
        responseCode: 201,
        responseJson: responseBody,
      });
    }

    return jsonResponse(responseBody, 201);
  };

  const PATCH = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const bodyResult = await readJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = patchUtmGovernanceSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid UTM governance update payload.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch13TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch13Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const existing = await runtime.repos.f63UtmGovernance.findById(
      tenantId,
      parsed.data.id,
    );
    if (!existing) {
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "UTM policy not found." } },
        404,
      );
    }

    const effectiveAllowedSources =
      parsed.data.allowedSources ??
      parseAllowedSourcesCsv(existing.allowedSources);
    const effectiveLowercaseForce =
      parsed.data.lowercaseForce ?? existing.lowercaseForce;

    let validation: ReturnType<typeof normalizeAndValidateUtm> | undefined;

    if (parsed.data.rawSource !== undefined) {
      validation = normalizeAndValidateUtm({
        rawSource: parsed.data.rawSource,
        rawMedium: parsed.data.rawMedium,
        rawCampaign: parsed.data.rawCampaign,
        allowedSources: effectiveAllowedSources,
        lowercaseForce: effectiveLowercaseForce,
      });

      if (!validation.valid) {
        return jsonResponse(
          {
            feature: FEATURE_CODE,
            error: {
              code: "UTM_SOURCE_DISALLOWED",
              message: validation.reason ?? "Disallowed utm_source value.",
            },
            validation,
          },
          422,
        );
      }
    }

    const normalizedAllowedSources = effectiveAllowedSources.map((source) => {
      const trimmed = source.trim().replace(/\s+/g, "_");
      return effectiveLowercaseForce ? trimmed.toLowerCase() : trimmed;
    });

    const existingPayload =
      existing.payloadJson && typeof existing.payloadJson === "object"
        ? (existing.payloadJson as Record<string, unknown>)
        : {};

    const totalLinks =
      parsed.data.totalLinks ??
      (typeof existingPayload.totalLinks === "number"
        ? existingPayload.totalLinks
        : 0);
    const compliantLinks =
      parsed.data.compliantLinks ??
      (typeof existingPayload.compliantLinks === "number"
        ? existingPayload.compliantLinks
        : 0);

    const cleanRatePct =
      parsed.data.totalLinks !== undefined ||
      parsed.data.compliantLinks !== undefined
        ? computeUtmCleanRate({ totalLinks, compliantLinks })
        : existing.cleanRatePct;

    const nextPolicyKey = parsed.data.policyKey ?? existing.policyKey;
    const nextStatus = parsed.data.status ?? existing.status;
    const nextPayloadJson: Record<string, unknown> = {
      ...existingPayload,
      totalLinks,
      compliantLinks,
      ...(validation ? { validation } : {}),
      ...(parsed.data.metadata !== undefined
        ? { metadata: parsed.data.metadata }
        : {}),
    };

    const auditChecksum = sha256Canonical({
      tenantId,
      policyKey: nextPolicyKey,
      allowedSources: normalizedAllowedSources,
      lowercaseForce: effectiveLowercaseForce,
      cleanRatePct,
      status: nextStatus,
      payloadJson: nextPayloadJson,
    });

    try {
      const updated = await runtime.repos.f63UtmGovernance.updateOptimistic({
        tenantId,
        id: parsed.data.id,
        expectedVersion: parsed.data.expectedVersion,
        data: {
          policyKey: nextPolicyKey,
          allowedSources: normalizedAllowedSources.join(","),
          lowercaseForce: effectiveLowercaseForce,
          cleanRatePct,
          status: nextStatus,
          payloadJson: nextPayloadJson,
          auditChecksum,
          updatedBy: actorId,
        },
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "update",
        amountCents: 0,
        payload: {
          expectedVersion: parsed.data.expectedVersion,
          newVersion: updated.version,
          cleanRatePct: updated.cleanRatePct,
          status: updated.status,
          ...(validation ? { validation } : {}),
        },
      });

      return jsonResponse(
        {
          feature: FEATURE_CODE,
          item: updated,
          ...(validation ? { validation } : {}),
        },
        200,
      );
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
      throw error;
    }
  };

  const DELETE = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const queryId = url.searchParams.get("id")?.trim();

    let rawInput: unknown;
    if (queryId) {
      rawInput = {
        id: queryId,
        workspaceId: url.searchParams.get("workspaceId") ?? undefined,
        tenantId: url.searchParams.get("tenantId") ?? undefined,
      };
    } else {
      const bodyResult = await readJsonBody(req);
      if (!bodyResult.ok) {
        return bodyResult.response;
      }
      rawInput = bodyResult.data;
    }

    const parsed = deleteUtmGovernanceSchema.safeParse(rawInput);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid delete parameters.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch13TenantId(
      req,
      parsed.data.workspaceId ?? parsed.data.tenantId,
    );
    const auth = await authorizeBatch13Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const deleted = await runtime.repos.f63UtmGovernance.deleteById(
      tenantId,
      parsed.data.id,
    );
    if (!deleted) {
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "UTM policy not found." } },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: parsed.data.id,
      actorId,
      action: "delete",
      amountCents: 0,
      payload: { id: parsed.data.id },
    });

    return jsonResponse(
      { feature: FEATURE_CODE, deleted: true, id: parsed.data.id },
      200,
    );
  };

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF63Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
