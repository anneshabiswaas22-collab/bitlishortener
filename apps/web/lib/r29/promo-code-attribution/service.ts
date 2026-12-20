import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type PromoPlatform = "stripe" | "shopify" | "razorpay";

export const PROMO_PLATFORMS: readonly PromoPlatform[] = [
  "stripe",
  "shopify",
  "razorpay",
] as const;

export type PromoLeakSeverity = "normal" | "warning" | "critical";
export type PromoLeakAction = "allow" | "throttle" | "pause_code";

export interface PromoLeakVelocityInput {
  redemptionsPerMinute: number;
  velocityCapRpm: number;
  distinctCardBinCount: number;
}

export interface PromoLeakEvaluation {
  leakAlerted: boolean;
  severity: PromoLeakSeverity;
  action: PromoLeakAction;
}

export interface SignPromoAttributionReceiptInput {
  tenantId: string;
  promoCode: string;
  partnerId: string;
  platform: PromoPlatform;
  signingSecret: string;
}

export interface VerifyPromoAttributionReceiptInput
  extends SignPromoAttributionReceiptInput {
  signature: string;
}

export function isPromoPlatform(value: string): value is PromoPlatform {
  return value === "stripe" || value === "shopify" || value === "razorpay";
}

/**
 * Normalizes a promo code to uppercase trimmed ASCII alphanumeric characters
 * plus hyphens (`-`) and underscores (`_`).
 */
export function normalizePromoCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
}

/**
 * Evaluates promo-code redemption velocity and distinct card-BIN dispersion
 * to detect leaked or abused creator/influencer codes.
 */
export function evaluatePromoLeakVelocity(
  params: PromoLeakVelocityInput,
): PromoLeakEvaluation {
  const cap =
    Number.isFinite(params.velocityCapRpm) && params.velocityCapRpm > 0
      ? params.velocityCapRpm
      : 1;
  const rpm =
    Number.isFinite(params.redemptionsPerMinute) &&
    params.redemptionsPerMinute > 0
      ? params.redemptionsPerMinute
      : 0;
  const bins =
    Number.isFinite(params.distinctCardBinCount) &&
    params.distinctCardBinCount > 0
      ? Math.floor(params.distinctCardBinCount)
      : 0;

  const ratio = rpm / cap;

  if (ratio >= 2 || (rpm > cap && bins >= 15)) {
    return {
      leakAlerted: true,
      severity: "critical",
      action: "pause_code",
    };
  }

  if (rpm >= cap || (ratio >= 0.8 && bins >= 8)) {
    return {
      leakAlerted: true,
      severity: "warning",
      action: "throttle",
    };
  }

  return {
    leakAlerted: false,
    severity: "normal",
    action: "allow",
  };
}

function buildCanonicalReceiptMessage(params: {
  tenantId: string;
  promoCode: string;
  partnerId: string;
  platform: PromoPlatform;
}): string {
  return [
    "R29-F53",
    params.tenantId.trim(),
    normalizePromoCode(params.promoCode),
    params.partnerId.trim(),
    params.platform,
  ].join("|");
}

/**
 * Signs a promo-code attribution receipt using HMAC-SHA256.
 */
export function signPromoAttributionReceipt(
  params: SignPromoAttributionReceiptInput,
): string {
  const message = buildCanonicalReceiptMessage(params);
  return createHmac("sha256", params.signingSecret)
    .update(message, "utf8")
    .digest("hex");
}

/**
 * Verifies a promo-code attribution receipt signature in constant time.
 */
export function verifyPromoAttributionReceipt(
  params: VerifyPromoAttributionReceiptInput,
): boolean {
  const expectedHex = signPromoAttributionReceipt(params);
  const providedHex = params.signature.trim().toLowerCase();
  if (expectedHex.length !== providedHex.length) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const providedBuf = Buffer.from(providedHex, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Computes a deterministic SHA-256 hash of a request payload for idempotency checks.
 */
export function computePromoRequestHash(payload: unknown): string {
  return createHash("sha256")
    .update(stableStringify(payload), "utf8")
    .digest("hex");
}

/**
 * Computes a SHA-256 audit checksum for a promo-code attribution record.
 */
export function computePromoAuditChecksum(params: {
  tenantId: string;
  promoCode: string;
  partnerId: string;
  platform: PromoPlatform;
  velocityCapRpm: number;
  leakAlerted: boolean;
  status: string;
}): string {
  return createHash("sha256")
    .update(
      stableStringify({
        featureCode: "R29-F53",
        tenantId: params.tenantId,
        promoCode: normalizePromoCode(params.promoCode),
        partnerId: params.partnerId,
        platform: params.platform,
        velocityCapRpm: params.velocityCapRpm,
        leakAlerted: params.leakAlerted,
        status: params.status,
      }),
      "utf8",
    )
    .digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}
