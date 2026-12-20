import {
  authorizeBatch10Request,
  extractBatch10TenantId,
  getR29Batch10Runtime,
  type R29Batch10Runtime,
} from "@/lib/r29/batch10/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildPrintSheetManifest,
  computeRequestHash,
  generateVectorQrSvg,
  normalizeHexColor,
  validateQrScanability,
  type PrintPaperSize,
} from "@/lib/r29/vector-qr-studio/service";

const FEATURE_CODE = "R29-F49";
const DEFAULT_MIN_CONTRAST = 4.5;

interface PrintSheetInput {
  paperSize?: PrintPaperSize;
  dpi?: number;
  columns?: number;
  rows?: number;
  qrCount?: number;
}

interface PostBodyInput {
  tenantId?: string;
  workspaceId?: string;
  qrKey?: string;
  destinationUrl?: string;
  fgHex?: string;
  bgHex?: string;
  moduleCount?: number;
  status?: string;
  watermarkFree?: boolean;
  idempotencyKey?: string;
  printSheet?: PrintSheetInput;
}

interface PatchBodyInput {
  tenantId?: string;
  workspaceId?: string;
  id?: string;
  expectedVersion?: number;
  destinationUrl?: string;
  fgHex?: string;
  bgHex?: string;
  moduleCount?: number;
  status?: string;
  watermarkFree?: boolean;
  printSheet?: PrintSheetInput;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function parsePaperSize(value: unknown): PrintPaperSize {
  return value === "Letter" ? "Letter" : "A4";
}

function resolvePrintSheet(input: PrintSheetInput | undefined) {
  return buildPrintSheetManifest({
    paperSize: parsePaperSize(input?.paperSize),
    dpi: typeof input?.dpi === "number" ? input.dpi : 300,
    columns: typeof input?.columns === "number" ? input.columns : 3,
    rows: typeof input?.rows === "number" ? input.rows : 4,
    qrCount: typeof input?.qrCount === "number" ? input.qrCount : 12,
  });
}

async function readJsonBody<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function createF49Handlers(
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

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();
    if (id) {
      const item = await runtime.repos.f49VectorQr.findById(
        auth.principal.tenantId,
        id,
      );
      if (!item) {
        return jsonResponse(
          {
            error: { code: "NOT_FOUND", message: "Vector QR asset not found." },
          },
          404,
        );
      }
      return jsonResponse({ feature: FEATURE_CODE, item });
    }

    const items = await runtime.repos.f49VectorQr.listByTenant(
      auth.principal.tenantId,
    );
    return jsonResponse({ feature: FEATURE_CODE, items });
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const body = await readJsonBody<PostBodyInput>(req);
    if (!body) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch10TenantId(
      req,
      body.tenantId || body.workspaceId,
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

    const idempKey =
      req.headers.get("Idempotency-Key")?.trim() ||
      body.idempotencyKey?.trim() ||
      "";
    const requestHash = computeRequestHash(body);

    if (idempKey) {
      const existing = await runtime.repos.idempotency.find(
        tenantId,
        FEATURE_CODE,
        idempKey,
      );
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return jsonResponse(
            {
              error: {
                code: "IDEMPOTENCY_CONFLICT",
                message:
                  "Idempotency key reused with a different request payload.",
              },
            },
            409,
          );
        }
        return jsonResponse(existing.responseJson, existing.responseCode);
      }
    }

    const destinationUrl = body.destinationUrl?.trim() ?? "";
    const qrKey = body.qrKey?.trim() ?? "";
    if (!destinationUrl || !qrKey) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "qrKey and destinationUrl are required.",
          },
        },
        400,
      );
    }

    let fgHex: string;
    let bgHex: string;
    try {
      fgHex = normalizeHexColor(body.fgHex ?? "#000000");
      bgHex = normalizeHexColor(body.bgHex ?? "#FFFFFF");
    } catch (err) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_HEX_COLOR",
            message: err instanceof Error ? err.message : "Invalid hex color.",
          },
        },
        422,
      );
    }

    const scanability = validateQrScanability(
      fgHex,
      bgHex,
      DEFAULT_MIN_CONTRAST,
    );
    if (!scanability.scannable) {
      return jsonResponse(
        {
          error: {
            code: "LOW_CONTRAST_UNSCANNABLE",
            message: `Contrast ratio ${scanability.contrastRatio} is below minimum ${scanability.minRatio}.`,
            contrastRatio: scanability.contrastRatio,
            minRatio: scanability.minRatio,
          },
        },
        422,
      );
    }

    let vectorAsset;
    let printSheet;
    try {
      vectorAsset = generateVectorQrSvg({
        destinationUrl,
        fgHex,
        bgHex,
        moduleCount: body.moduleCount,
      });
      printSheet = resolvePrintSheet(body.printSheet);
    } catch (err) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message:
              err instanceof Error ? err.message : "Invalid QR configuration.",
          },
        },
        400,
      );
    }

    const payloadJson = {
      vectorAsset,
      printSheet,
      scanability,
      watermarkFree: true as const,
    };

    const created = await runtime.repos.f49VectorQr.create({
      tenantId,
      idempotencyKey: idempKey || null,
      qrKey,
      destinationUrl,
      fgHex,
      bgHex,
      contrastRatio: scanability.contrastRatio,
      watermarkFree: true,
      status: body.status?.trim() || "active",
      payloadJson,
      auditChecksum: vectorAsset.sha256,
      version: 1,
      createdBy: actorId,
      updatedBy: actorId,
    });

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: created.id,
      actorId,
      action: "CREATE",
      amountCents: 0,
      payload: {
        qrKey,
        destinationUrl,
        contrastRatio: scanability.contrastRatio,
        watermarkFree: true,
        svgSha256: vectorAsset.sha256,
        printSheet,
      },
    });

    const responseBody = {
      feature: FEATURE_CODE,
      item: created,
      vectorAsset,
      printSheet,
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
  }

  async function PATCH(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const body = await readJsonBody<PatchBodyInput>(req);
    if (!body) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch10TenantId(
      req,
      body.tenantId || body.workspaceId,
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
    const id = body.id?.trim() ?? "";
    const expectedVersion = body.expectedVersion;

    if (!id || !Number.isInteger(expectedVersion)) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "id and integer expectedVersion are required.",
          },
        },
        400,
      );
    }

    const current = await runtime.repos.f49VectorQr.findById(tenantId, id);
    if (!current) {
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "Vector QR asset not found." } },
        404,
      );
    }

    let fgHex: string;
    let bgHex: string;
    try {
      fgHex = normalizeHexColor(body.fgHex ?? current.fgHex);
      bgHex = normalizeHexColor(body.bgHex ?? current.bgHex);
    } catch (err) {
      return jsonResponse(
        {
          error: {
            code: "INVALID_HEX_COLOR",
            message: err instanceof Error ? err.message : "Invalid hex color.",
          },
        },
        422,
      );
    }

    const scanability = validateQrScanability(
      fgHex,
      bgHex,
      DEFAULT_MIN_CONTRAST,
    );
    if (!scanability.scannable) {
      return jsonResponse(
        {
          error: {
            code: "LOW_CONTRAST_UNSCANNABLE",
            message: `Contrast ratio ${scanability.contrastRatio} is below minimum ${scanability.minRatio}.`,
            contrastRatio: scanability.contrastRatio,
            minRatio: scanability.minRatio,
          },
        },
        422,
      );
    }

    const destinationUrl =
      body.destinationUrl?.trim() || current.destinationUrl;
    const vectorAsset = generateVectorQrSvg({
      destinationUrl,
      fgHex,
      bgHex,
      moduleCount: body.moduleCount,
    });
    const printSheet = resolvePrintSheet(body.printSheet);

    try {
      const updated = await runtime.repos.f49VectorQr.updateOptimistic({
        tenantId,
        id,
        expectedVersion: expectedVersion as number,
        data: {
          destinationUrl,
          fgHex,
          bgHex,
          contrastRatio: scanability.contrastRatio,
          watermarkFree: true,
          status: body.status?.trim() || current.status,
          payloadJson: {
            vectorAsset,
            printSheet,
            scanability,
            watermarkFree: true as const,
          },
          auditChecksum: vectorAsset.sha256,
          updatedBy: actorId,
        },
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "UPDATE",
        amountCents: 0,
        payload: {
          destinationUrl,
          contrastRatio: scanability.contrastRatio,
          watermarkFree: true,
          svgSha256: vectorAsset.sha256,
          printSheet,
          version: updated.version,
        },
      });

      return jsonResponse({
        feature: FEATURE_CODE,
        item: updated,
        vectorAsset,
        printSheet,
      });
    } catch (err) {
      if (err instanceof OptimisticLockConflictError) {
        return jsonResponse(
          { error: { code: "OPTIMISTIC_LOCK_CONFLICT", message: err.message } },
          409,
        );
      }
      if (err instanceof EntityNotFoundError) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: err.message } },
          404,
        );
      }
      throw err;
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch10TenantId(req);
    const auth = await authorizeBatch10Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim() ?? "";
    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "id query parameter is required.",
          },
        },
        400,
      );
    }

    const tenantId = auth.principal.tenantId;
    const deleted = await runtime.repos.f49VectorQr.deleteById(tenantId, id);
    if (!deleted) {
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "Vector QR asset not found." } },
        404,
      );
    }

    await runtime.repos.auditLedger.append({
      tenantId,
      featureCode: FEATURE_CODE,
      entityId: id,
      actorId: auth.principal.actorId,
      action: "DELETE",
      amountCents: 0,
      payload: { id, deleted: true },
    });

    return jsonResponse({ feature: FEATURE_CODE, deleted: true, id });
  }

  return { GET, POST, PATCH, DELETE };
}

export const { GET, POST, PATCH, DELETE } = createF49Handlers();
