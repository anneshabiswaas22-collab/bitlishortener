import {
  authorizeBatch10Request,
  extractBatch10TenantId,
  getR29Batch10Runtime,
  type R29Batch10Runtime,
} from "@/lib/r29/batch10/composition-root";
import {
  computeFraudAuditChecksum,
  evaluateClickFraudSignal,
  isAppealStatus,
  isValidAppealTransition,
  signFraudVerdict,
  type AppealStatus,
} from "@/lib/r29/click-fraud-shield/service";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import { sha256Canonical } from "@/lib/r29/shared/resilience";

const FEATURE_CODE = "R29-F46";

interface CreateRuleBody {
  tenantId?: string;
  workspaceId?: string;
  idempotencyKey?: string;
  ruleKey?: string;
  partnerId?: string;
  asnHash?: string;
  tlsFingerprintHash?: string;
  referrerEmailHash?: string;
  buyerEmailHash?: string;
  couponExtensionDetected?: boolean;
  clicksPerMinute?: number;
  metadata?: Record<string, unknown>;
}

interface UpdateRuleBody {
  tenantId?: string;
  workspaceId?: string;
  id?: string;
  expectedVersion?: number;
  appealStatus?: string;
  appealNote?: string;
  status?: string;
}

interface DeleteRuleBody {
  tenantId?: string;
  workspaceId?: string;
  id?: string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function parseJsonObject<T>(
  req: Request,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  try {
    const parsed: unknown = await req.json();
    if (!isPlainRecord(parsed)) {
      return {
        ok: false,
        response: jsonResponse(
          {
            error: {
              code: "INVALID_BODY",
              message: "Request body must be a JSON object.",
            },
          },
          400,
        ),
      };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    };
  }
}

export function createF46Handlers(
  runtimeProvider: () => R29Batch10Runtime = () => getR29Batch10Runtime(),
) {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch10TenantId(req);
    const auth = await authorizeBatch10Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const tenantId = auth.principal.tenantId;
    const id = new URL(req.url).searchParams.get("id")?.trim() ?? "";

    try {
      if (id.length > 0) {
        const item = await runtime.repos.f46FraudShield.findById(tenantId, id);
        if (!item) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Fraud shield record not found.",
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ feature: FEATURE_CODE, item }, 200);
      }

      const items = await runtime.repos.f46FraudShield.listByTenant(tenantId);
      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse({ feature: FEATURE_CODE, items }, 200);
    } catch {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to load fraud shield records.",
          },
        },
        500,
      );
    }
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const parsed = await parseJsonObject<CreateRuleBody>(req);
    if (!parsed.ok) {
      return parsed.response;
    }

    const body = parsed.data;
    const requestedTenantId = extractBatch10TenantId(
      req,
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined,
    );

    const auth = await authorizeBatch10Request({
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

    const ruleKey = typeof body.ruleKey === "string" ? body.ruleKey.trim() : "";
    const partnerId =
      typeof body.partnerId === "string" ? body.partnerId.trim() : "";
    if (!ruleKey || !partnerId) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "ruleKey and partnerId are required non-empty strings.",
          },
        },
        400,
      );
    }

    const asnHash = typeof body.asnHash === "string" ? body.asnHash.trim() : "";
    const tlsFingerprintHash =
      typeof body.tlsFingerprintHash === "string"
        ? body.tlsFingerprintHash.trim()
        : "";
    const referrerEmailHash =
      typeof body.referrerEmailHash === "string"
        ? body.referrerEmailHash.trim()
        : "";
    const buyerEmailHash =
      typeof body.buyerEmailHash === "string" ? body.buyerEmailHash.trim() : "";
    const couponExtensionDetected = body.couponExtensionDetected === true;
    const clicksPerMinute =
      typeof body.clicksPerMinute === "number" &&
      Number.isFinite(body.clicksPerMinute) &&
      body.clicksPerMinute >= 0
        ? body.clicksPerMinute
        : 0;

    const idempHeader = req.headers.get("idempotency-key")?.trim() ?? "";
    const idempKey =
      idempHeader ||
      (typeof body.idempotencyKey === "string"
        ? body.idempotencyKey.trim()
        : "");

    const canonicalInput = {
      ruleKey,
      partnerId,
      asnHash,
      tlsFingerprintHash,
      referrerEmailHash,
      buyerEmailHash,
      couponExtensionDetected,
      clicksPerMinute,
    };
    const requestHash = sha256Canonical(canonicalInput);

    try {
      if (idempKey.length > 0) {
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
                    "Idempotency key was already used with a different request payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
          );
        }
      }

      const evaluation = evaluateClickFraudSignal({
        asnHash,
        tlsFingerprintHash,
        referrerEmailHash,
        buyerEmailHash,
        couponExtensionDetected,
        clicksPerMinute,
      });

      const verdictSignature = signFraudVerdict({
        tenantId,
        ruleKey,
        verdict: evaluation.verdict,
        anomalyScore: evaluation.anomalyScore,
        signingSecret: runtime.signingSecret,
      });

      const payloadJson = {
        asnHash,
        tlsFingerprintHash,
        referrerEmailHash,
        buyerEmailHash,
        couponExtensionDetected,
        clicksPerMinute,
        reasons: evaluation.reasons,
        verdict: evaluation.verdict,
        verdictSignature,
        ...(isPlainRecord(body.metadata) ? { metadata: body.metadata } : {}),
      };

      const auditChecksum = computeFraudAuditChecksum({
        tenantId,
        ruleKey,
        partnerId,
        anomalyScore: evaluation.anomalyScore,
        selfRefBlocked: evaluation.selfRefBlocked,
        verdict: evaluation.verdict,
        reasons: evaluation.reasons,
      });

      const created = await runtime.repos.f46FraudShield.create({
        tenantId,
        idempotencyKey: idempKey || null,
        ruleKey,
        partnerId,
        anomalyScore: evaluation.anomalyScore,
        appealStatus: "active",
        selfRefBlocked: evaluation.selfRefBlocked,
        status: evaluation.verdict,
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
          ruleKey,
          partnerId,
          anomalyScore: evaluation.anomalyScore,
          selfRefBlocked: evaluation.selfRefBlocked,
          verdict: evaluation.verdict,
        },
      });

      const responseBody = {
        feature: FEATURE_CODE,
        item: created,
        evaluation,
        verdictSignature,
      };

      if (idempKey.length > 0) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: FEATURE_CODE,
          idempKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responseBody, 201);
    } catch {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to evaluate and persist fraud shield record.",
          },
        },
        500,
      );
    }
  }

  async function PATCH(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const parsed = await parseJsonObject<UpdateRuleBody>(req);
    if (!parsed.ok) {
      return parsed.response;
    }

    const body = parsed.data;
    const requestedTenantId = extractBatch10TenantId(
      req,
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined,
    );

    const auth = await authorizeBatch10Request({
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
            code: "VALIDATION_ERROR",
            message: "id and positive integer expectedVersion are required.",
          },
        },
        400,
      );
    }

    try {
      const existing = await runtime.repos.f46FraudShield.findById(
        tenantId,
        id,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Fraud shield record not found.",
            },
          },
          404,
        );
      }

      const updateData: Record<string, unknown> = {
        updatedBy: actorId,
      };

      if (body.appealStatus !== undefined) {
        if (!isAppealStatus(body.appealStatus)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_APPEAL_STATUS",
                message: `Unsupported appealStatus: ${String(body.appealStatus)}.`,
              },
            },
            422,
          );
        }

        const currentAppealStatus: AppealStatus = isAppealStatus(
          existing.appealStatus,
        )
          ? existing.appealStatus
          : "active";

        if (!isValidAppealTransition(currentAppealStatus, body.appealStatus)) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_APPEAL_TRANSITION",
                message: `Cannot transition appealStatus from ${currentAppealStatus} to ${body.appealStatus}.`,
              },
            },
            422,
          );
        }

        updateData.appealStatus = body.appealStatus;
        if (body.appealStatus === "cleared") {
          updateData.status = "allow";
        } else if (body.appealStatus === "upheld") {
          updateData.status = "block";
        }
      }

      if (typeof body.status === "string" && body.status.trim().length > 0) {
        updateData.status = body.status.trim();
      }

      if (typeof body.appealNote === "string") {
        const currentPayload = isPlainRecord(existing.payloadJson)
          ? existing.payloadJson
          : {};
        updateData.payloadJson = {
          ...currentPayload,
          appealNote: body.appealNote.trim(),
        };
      }

      updateData.auditChecksum = computeFraudAuditChecksum({
        tenantId,
        id,
        expectedVersion,
        appealStatus: updateData.appealStatus ?? existing.appealStatus,
        status: updateData.status ?? existing.status,
      });

      const updated = await runtime.repos.f46FraudShield.updateOptimistic({
        tenantId,
        id,
        expectedVersion,
        data: updateData,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "update",
        amountCents: 0,
        payload: {
          previousVersion: expectedVersion,
          newVersion: updated.version,
          appealStatus: updated.appealStatus,
          status: updated.status,
        },
      });

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse({ feature: FEATURE_CODE, item: updated }, 200);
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
          {
            error: {
              code: "NOT_FOUND",
              message: error.message,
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
            message: "Failed to update fraud shield record.",
          },
        },
        500,
      );
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    let body: DeleteRuleBody = {};
    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const parsed = await parseJsonObject<DeleteRuleBody>(req);
      if (!parsed.ok) {
        return parsed.response;
      }
      body = parsed.data;
    }

    const requestedTenantId = extractBatch10TenantId(
      req,
      typeof body.tenantId === "string"
        ? body.tenantId
        : typeof body.workspaceId === "string"
          ? body.workspaceId
          : undefined,
    );

    const auth = await authorizeBatch10Request({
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
    const queryId = new URL(req.url).searchParams.get("id")?.trim() ?? "";
    const bodyId = typeof body.id === "string" ? body.id.trim() : "";
    const id = queryId || bodyId;

    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "id is required to delete a fraud shield record.",
          },
        },
        400,
      );
    }

    try {
      const deleted = await runtime.repos.f46FraudShield.deleteById(
        tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Fraud shield record not found.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: id,
        actorId,
        action: "delete",
        amountCents: 0,
        payload: { id },
      });

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse({ feature: FEATURE_CODE, deleted: true, id }, 200);
    } catch {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to delete fraud shield record.",
          },
        },
        500,
      );
    }
  }

  return { GET, POST, PATCH, DELETE };
}

const handlers = createF46Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
