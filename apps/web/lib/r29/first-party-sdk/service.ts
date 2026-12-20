import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type ConsentMode = "gdpr_strict" | "ccpa_opt_out" | "essential_only";

export type AttributionStrategyMode =
  | "first_party_cname_cookie"
  | "probabilistic_s2s_token"
  | "suppressed_no_consent";

export interface SignS2sAttributionTokenParams {
  tenantId: string;
  clickId: string;
  cnameHost: string;
  issuedAtEpochSec: number;
  signingSecret: string;
}

export interface VerifyS2sAttributionTokenParams
  extends SignS2sAttributionTokenParams {
  token: string;
}

export interface ResolveAttributionStrategyParams {
  cookieBlocked: boolean;
  gdprConsentGranted: boolean;
  consentMode: ConsentMode;
  probabilisticFallback: boolean;
}

export interface AttributionStrategyDecision {
  mode: AttributionStrategyMode;
  cookieless: boolean;
  matchConfidence: number;
}

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function normalizeCnameHost(rawHost: string): string {
  const cleaned = rawHost.trim().toLowerCase().replace(/\.$/, "");
  if (
    cleaned.length === 0 ||
    cleaned.includes("\r") ||
    cleaned.includes("\n") ||
    cleaned.includes("/") ||
    cleaned.includes(":") ||
    !HOSTNAME_PATTERN.test(cleaned)
  ) {
    throw new Error(`Invalid first-party CNAME hostname: ${rawHost}`);
  }
  return cleaned;
}

function buildCanonicalTokenInput(params: {
  tenantId: string;
  clickId: string;
  cnameHost: string;
  issuedAtEpochSec: number;
}): string {
  const normalizedHost = normalizeCnameHost(params.cnameHost);
  if (!params.tenantId.trim()) {
    throw new Error("tenantId must be a non-empty string.");
  }
  if (!params.clickId.trim()) {
    throw new Error("clickId must be a non-empty string.");
  }
  if (
    !Number.isInteger(params.issuedAtEpochSec) ||
    params.issuedAtEpochSec <= 0
  ) {
    throw new Error("issuedAtEpochSec must be a positive integer.");
  }
  return [
    "r29-f42-s2s-v1",
    params.tenantId.trim(),
    params.clickId.trim(),
    normalizedHost,
    String(params.issuedAtEpochSec),
  ].join("|");
}

/**
 * Produces a deterministic, domain-separated server-to-server attribution token
 * bound to the tenant, click, first-party CNAME host, and issuance timestamp.
 * Format: `s2s_v1.<sha256_payload_digest>.<hmac_sha256_signature>`.
 */
export function signS2sAttributionToken(
  params: SignS2sAttributionTokenParams,
): string {
  if (!params.signingSecret || params.signingSecret.length < 16) {
    throw new Error("signingSecret must be at least 16 characters.");
  }
  const canonical = buildCanonicalTokenInput(params);
  const payloadDigest = createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");
  const signature = createHmac("sha256", params.signingSecret)
    .update(canonical, "utf8")
    .digest("hex");
  return `s2s_v1.${payloadDigest}.${signature}`;
}

/**
 * Verifies an S2S attribution token in constant time using `crypto.timingSafeEqual`.
 */
export function verifyS2sAttributionToken(
  params: VerifyS2sAttributionTokenParams,
): boolean {
  if (!params.token || typeof params.token !== "string") {
    return false;
  }
  let expected: string;
  try {
    expected = signS2sAttributionToken({
      tenantId: params.tenantId,
      clickId: params.clickId,
      cnameHost: params.cnameHost,
      issuedAtEpochSec: params.issuedAtEpochSec,
      signingSecret: params.signingSecret,
    });
  } catch {
    return false;
  }

  const providedBuf = Buffer.from(params.token, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Resolves the active first-party attribution strategy while strictly enforcing
 * GDPR consent gates and falling back to cookieless S2S tokens under Safari ITP
 * or adblocker cookie suppression.
 */
export function resolveAttributionStrategy(
  params: ResolveAttributionStrategyParams,
): AttributionStrategyDecision {
  // Hard privacy gate: strict GDPR mode never tracks without explicit consent.
  if (params.consentMode === "gdpr_strict" && !params.gdprConsentGranted) {
    return {
      mode: "suppressed_no_consent",
      cookieless: true,
      matchConfidence: 0,
    };
  }

  // Safari ITP / adblocker cookie blocking fallback.
  if (params.cookieBlocked) {
    if (params.probabilisticFallback) {
      return {
        mode: "probabilistic_s2s_token",
        cookieless: true,
        matchConfidence: 0.78,
      };
    }
    return {
      mode: "suppressed_no_consent",
      cookieless: true,
      matchConfidence: 0,
    };
  }

  // Essential-only mode only uses first-party cookies when consent is granted.
  if (params.consentMode === "essential_only" && !params.gdprConsentGranted) {
    if (params.probabilisticFallback) {
      return {
        mode: "probabilistic_s2s_token",
        cookieless: true,
        matchConfidence: 0.72,
      };
    }
    return {
      mode: "suppressed_no_consent",
      cookieless: true,
      matchConfidence: 0,
    };
  }

  return {
    mode: "first_party_cname_cookie",
    cookieless: false,
    matchConfidence: 0.99,
  };
}

/**
 * Builds a validated, CRLF-safe first-party CNAME attribution header value.
 */
export function buildFirstPartyCnameHeader(cnameHost: string): string {
  const normalized = normalizeCnameHost(cnameHost);
  return `cname=${normalized}; SameSite=Lax; Secure; HttpOnly`;
}
