import { createHmac, timingSafeEqual } from "node:crypto";

export const MAX_BULK_BATCH_ROWS = 100_000;
export const LAZY_HYDRATION_THRESHOLD = 10_000;
export const DEFAULT_CHUNK_SIZE = 1_000;

export interface PlanBulkLinkQrBatchParams {
  rowCount: number;
  includeQrVectors: boolean;
  chunkSize?: number;
}

export interface BulkLinkQrBatchPlan {
  valid: boolean;
  rowCount: number;
  chunkCount: number;
  lazyHydration: boolean;
  estimatedDurationMs: number;
  reason?: string;
}

export interface SignBulkExportUrlParams {
  tenantId: string;
  batchKey: string;
  expiresAtEpochSec: number;
  signingSecret: string;
}

export interface VerifyBulkExportSignatureParams {
  tenantId: string;
  batchKey: string;
  expiresAtEpochSec: number;
  signingSecret: string;
  signature: string;
  nowEpochSec?: number;
}

export function planBulkLinkQrBatch(
  params: PlanBulkLinkQrBatchParams,
): BulkLinkQrBatchPlan {
  const { rowCount, includeQrVectors } = params;
  const rawChunkSize = params.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const effectiveChunkSize =
    Number.isFinite(rawChunkSize) && rawChunkSize >= 1
      ? Math.trunc(rawChunkSize)
      : DEFAULT_CHUNK_SIZE;

  if (!Number.isFinite(rowCount) || !Number.isInteger(rowCount)) {
    return {
      valid: false,
      rowCount,
      chunkCount: 0,
      lazyHydration: false,
      estimatedDurationMs: 0,
      reason: "rowCount must be a finite integer.",
    };
  }

  if (rowCount < 1) {
    return {
      valid: false,
      rowCount,
      chunkCount: 0,
      lazyHydration: false,
      estimatedDurationMs: 0,
      reason: "rowCount must be at least 1.",
    };
  }

  if (rowCount > MAX_BULK_BATCH_ROWS) {
    return {
      valid: false,
      rowCount,
      chunkCount: 0,
      lazyHydration: true,
      estimatedDurationMs: 0,
      reason: `rowCount exceeds maximum batch size of ${MAX_BULK_BATCH_ROWS}.`,
    };
  }

  const chunkCount = Math.ceil(rowCount / effectiveChunkSize);
  const lazyHydration = rowCount > LAZY_HYDRATION_THRESHOLD;
  const perRowMs = includeQrVectors ? 1.8 : 0.45;
  const estimatedDurationMs = Math.ceil(rowCount * perRowMs) + chunkCount * 15;

  return {
    valid: true,
    rowCount,
    chunkCount,
    lazyHydration,
    estimatedDurationMs,
  };
}

function buildExportSigningPayload(params: {
  tenantId: string;
  batchKey: string;
  expiresAtEpochSec: number;
}): string {
  return `${params.tenantId}:${params.batchKey}:${params.expiresAtEpochSec}`;
}

export function signBulkExportUrl(params: SignBulkExportUrlParams): string {
  const payload = buildExportSigningPayload(params);
  return createHmac("sha256", params.signingSecret)
    .update(payload, "utf8")
    .digest("hex");
}

export function verifyBulkExportSignature(
  params: VerifyBulkExportSignatureParams,
): boolean {
  if (!params.signature || typeof params.signature !== "string") {
    return false;
  }

  if (!/^[0-9a-f]+$/i.test(params.signature)) {
    return false;
  }

  const nowEpochSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(params.expiresAtEpochSec) ||
    params.expiresAtEpochSec < nowEpochSec
  ) {
    return false;
  }

  const expectedHex = signBulkExportUrl({
    tenantId: params.tenantId,
    batchKey: params.batchKey,
    expiresAtEpochSec: params.expiresAtEpochSec,
    signingSecret: params.signingSecret,
  });

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(params.signature, "hex");

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, actualBuf);
}
