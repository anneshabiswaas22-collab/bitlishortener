import {
  authorizeBatch12Request,
  extractBatch12TenantId,
  getR29Batch12Runtime,
  type R29Batch12Runtime,
} from "@/lib/r29/batch12/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";
import {
  buildDualCaSslPlan,
  sanitizeCustomCssTokens,
  validateCustomDomain,
  type CssTokenAuditResult,
  type DualCaSslPlan,
} from "@/lib/r29/whitelabel-portal/service";

const FEATURE_CODE = "R29-F58";

function jsonResponse(
  body: unknown,
  status: number,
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractCssTokensRecord(
  body: Record<string, unknown>,
): Record<string, string> | null {
  const candidate =
    body.cssTokens !== undefined ? body.cssTokens : body.customCssTokens;
  if (candidate === undefined) {
    return null;
  }
  if (!isPlainObject(candidate)) {
    return null;
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(candidate)) {
    result[key] = typeof value === "string" ? value : String(value ?? "");
  }
  return result;
}

function getIdempotencyKey(
  req: Request,
  body: Record<string, unknown>,
): string {
  const headerKey = req.headers.get("idempotency-key")?.trim();
  if (headerKey) {
    return headerKey;
  }
  if (typeof body.idempotencyKey === "string") {
    return body.idempotencyKey.trim();
  }
  return "";
}

async function readJsonObject(
  req: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await req.json();
    if (!isPlainObject(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface F58Handlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF58Handlers(
  runtimeProvider: () => R29Batch12Runtime = () => getR29Batch12Runtime(),
): F58Handlers {
  const GET = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch12TenantId(req);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();
    if (id) {
      const item = await runtime.repos.f58WhitelabelPortal.findById(
        auth.principal.tenantId,
        id,
      );
      if (!item) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "White-label portal not found.",
            },
          },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item }, 200);
    }

    const items = await runtime.repos.f58WhitelabelPortal.listByTenant(
      auth.principal.tenantId,
    );
    return jsonResponse({ feature: FEATURE_CODE, items }, 200);
  };

  const POST = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const body = await readJsonObject(req);
    if (!body) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be a JSON object.",
          },
        },
        400,
      );
    }

    const bodyTenantId =
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined;

    const requestedTenantId = extractBatch12TenantId(req, bodyTenantId);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const rawDomain =
      typeof body.customDomain === "string" ? body.customDomain : "";
    const domainCheck = validateCustomDomain(rawDomain);
    if (!domainCheck.valid) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_CUSTOM_DOMAIN",
            message: domainCheck.reason ?? "Invalid or reserved custom domain.",
            normalized: domainCheck.normalized,
          },
        },
        422,
      );
    }

    const rawCssInput =
      body.cssTokens !== undefined ? body.cssTokens : body.customCssTokens;
    if (rawCssInput !== undefined && !isPlainObject(rawCssInput)) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_CSS_TOKENS",
            message:
              "cssTokens must be an object mapping token names to string values.",
          },
        },
        422,
      );
    }

    const cssTokens = extractCssTokensRecord(body) ?? {};
    const cssAudit = sanitizeCustomCssTokens(cssTokens);
    if (!cssAudit.safe) {
      return jsonResponse(
        {
          error: {
            code: "UNSAFE_CSS_TOKENS",
            message: "Custom CSS tokens contain disallowed directives.",
            blockedKeys: cssAudit.blockedKeys,
          },
        },
        422,
      );
    }

    const zeroBranding =
      typeof body.zeroBranding === "boolean" ? body.zeroBranding : true;
    const status =
      typeof body.status === "string" && body.status.trim().length > 0
        ? body.status.trim()
        : "pending_dns";

    const sslPlan = buildDualCaSslPlan(domainCheck.normalized);
    const idempKey = getIdempotencyKey(req, body);
    const requestHash = sha256Canonical({
      customDomain: domainCheck.normalized,
      zeroBranding,
      status,
      cssTokens: cssAudit.sanitized,
    });

    if (idempKey) {
      const existing = await runtime.repos.idempotency.find(
        auth.principal.tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return jsonResponse(
            {
              error: {
                code: "IDEMPOTENCY_KEY_REUSED",
                message:
                  "Idempotency key was already used with a different request payload.",
              },
            },
            409,
          );
        }
        return jsonResponse(existing.responseJson, existing.responseCode, {
          "X-Idempotent-Replay": "true",
        });
      }
    }

    const auditChecksum = sha256Canonical({
      tenantId: auth.principal.tenantId,
      customDomain: domainCheck.normalized,
      sslPlan,
      cssTokens: cssAudit.sanitized,
      zeroBranding,
      status,
    });

    const created = await runtime.repos.f58WhitelabelPortal.create({
      tenantId: auth.principal.tenantId,
      idempotencyKey: idempKey || null,
      customDomain: domainCheck.normalized,
      sslCaPrimary: sslPlan.primaryCa,
      sslCaFallback: sslPlan.fallbackCa,
      zeroBranding,
      status,
      payloadJson: {
        sslPlan,
        cssAudit,
        customCssTokens: cssAudit.sanitized,
      },
      auditChecksum,
      version: 1,
      createdBy: auth.principal.actorId,
      updatedBy: auth.principal.actorId,
    });

    await runtime.repos.auditLedger.append({
      tenantId: auth.principal.tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId: auth.principal.actorId,
      action: "CREATE_WHITELABEL_PORTAL",
      amountCents: 0,
      payload: {
        customDomain: domainCheck.normalized,
        sslCaPrimary: sslPlan.primaryCa,
        sslCaFallback: sslPlan.fallbackCa,
        zeroBranding,
        status,
      },
    });

    const responseJson = {
      feature: FEATURE_CODE,
      item: created,
      sslPlan,
      cssAudit,
    };

    if (idempKey) {
      await runtime.repos.idempotency.save({
        tenantId: auth.principal.tenantId,
        routeKey: FEATURE_CODE,
        idempKey,
        requestHash,
        responseCode: 201,
        responseJson,
      });
    }

    return jsonResponse(responseJson, 201);
  };

  const PATCH = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const body = await readJsonObject(req);
    if (!body) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be a JSON object.",
          },
        },
        400,
      );
    }

    const bodyTenantId =
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined;

    const requestedTenantId = extractBatch12TenantId(req, bodyTenantId);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const id = typeof body.id === "string" ? body.id.trim() : "";
    const expectedVersion = body.expectedVersion;
    if (
      !id ||
      typeof expectedVersion !== "number" ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_UPDATE_REQUEST",
            message:
              "Both id and positive integer expectedVersion are required.",
          },
        },
        400,
      );
    }

    const updateData: Record<string, unknown> = {
      updatedBy: auth.principal.actorId,
    };
    let sslPlan: DualCaSslPlan | undefined;
    let cssAudit: CssTokenAuditResult | undefined;

    if (body.customDomain !== undefined) {
      const rawDomain =
        typeof body.customDomain === "string" ? body.customDomain : "";
      const domainCheck = validateCustomDomain(rawDomain);
      if (!domainCheck.valid) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_CUSTOM_DOMAIN",
              message:
                domainCheck.reason ?? "Invalid or reserved custom domain.",
              normalized: domainCheck.normalized,
            },
          },
          422,
        );
      }
      sslPlan = buildDualCaSslPlan(domainCheck.normalized);
      updateData.customDomain = domainCheck.normalized;
      updateData.sslCaPrimary = sslPlan.primaryCa;
      updateData.sslCaFallback = sslPlan.fallbackCa;
    }

    const rawCssInput =
      body.cssTokens !== undefined ? body.cssTokens : body.customCssTokens;
    if (rawCssInput !== undefined) {
      if (!isPlainObject(rawCssInput)) {
        return jsonResponse(
          {
            error: {
              code: "INVALID_CSS_TOKENS",
              message:
                "cssTokens must be an object mapping token names to string values.",
            },
          },
          422,
        );
      }
      const cssTokens = extractCssTokensRecord(body) ?? {};
      cssAudit = sanitizeCustomCssTokens(cssTokens);
      if (!cssAudit.safe) {
        return jsonResponse(
          {
            error: {
              code: "UNSAFE_CSS_TOKENS",
              message: "Custom CSS tokens contain disallowed directives.",
              blockedKeys: cssAudit.blockedKeys,
            },
          },
          422,
        );
      }
    }

    if (typeof body.zeroBranding === "boolean") {
      updateData.zeroBranding = body.zeroBranding;
    }
    if (typeof body.status === "string" && body.status.trim().length > 0) {
      updateData.status = body.status.trim();
    }

    if (sslPlan || cssAudit) {
      const payloadJson: Record<string, unknown> = {};
      if (sslPlan) {
        payloadJson.sslPlan = sslPlan;
      }
      if (cssAudit) {
        payloadJson.cssAudit = cssAudit;
        payloadJson.customCssTokens = cssAudit.sanitized;
      }
      updateData.payloadJson = payloadJson;
    }

    updateData.auditChecksum = sha256Canonical({
      tenantId: auth.principal.tenantId,
      id,
      expectedVersion,
      updateData,
    });

    try {
      const updated = await runtime.repos.f58WhitelabelPortal.updateOptimistic({
        tenantId: auth.principal.tenantId,
        id,
        expectedVersion,
        data: updateData,
      });

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId: auth.principal.actorId,
        action: "UPDATE_WHITELABEL_PORTAL",
        amountCents: 0,
        payload: {
          expectedVersion,
          newVersion: updated.version,
          customDomain: updated.customDomain,
          status: updated.status,
          zeroBranding: updated.zeroBranding,
        },
      });

      const resolvedSslPlan =
        sslPlan ?? buildDualCaSslPlan(updated.customDomain);
      return jsonResponse(
        {
          feature: FEATURE_CODE,
          item: updated,
          sslPlan: resolvedSslPlan,
          ...(cssAudit ? { cssAudit } : {}),
        },
        200,
      );
    } catch (error: unknown) {
      if (error instanceof OptimisticLockConflictError) {
        return jsonResponse(
          {
            error: { code: "OPTIMISTIC_LOCK_CONFLICT", message: error.message },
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
      throw error;
    }
  };

  const DELETE = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const queryId = url.searchParams.get("id")?.trim() ?? "";

    let body: Record<string, unknown> | null = null;
    if (!queryId) {
      body = await readJsonObject(req);
    }

    const bodyTenantId =
      body && typeof body.tenantId === "string"
        ? body.tenantId
        : body && typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined;

    const requestedTenantId = extractBatch12TenantId(req, bodyTenantId);
    const auth = await authorizeBatch12Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const id =
      queryId || (body && typeof body.id === "string" ? body.id.trim() : "");
    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "MISSING_ID",
            message: "Portal id is required for deletion.",
          },
        },
        400,
      );
    }

    const deleted = await runtime.repos.f58WhitelabelPortal.deleteById(
      auth.principal.tenantId,
      id,
    );
    if (!deleted) {
      return jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "White-label portal not found.",
          },
        },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId: auth.principal.tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId: auth.principal.actorId,
      action: "DELETE_WHITELABEL_PORTAL",
      amountCents: 0,
      payload: { id },
    });

    return jsonResponse({ feature: FEATURE_CODE, deleted: true, id }, 200);
  };

  return { GET, POST, PATCH, DELETE };
}

const defaultHandlers = createF58Handlers();

export const GET = defaultHandlers.GET;
export const POST = defaultHandlers.POST;
export const PATCH = defaultHandlers.PATCH;
export const DELETE = defaultHandlers.DELETE;
