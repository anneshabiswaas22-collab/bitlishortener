import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type CapiProvider = "meta_v20" | "google_ads_v17" | "tiktok_v1_3";

const PROVIDER_SCHEMA_VERSIONS: Record<CapiProvider, string> = {
  meta_v20: "20.0",
  google_ads_v17: "17.0",
  tiktok_v1_3: "1.3",
};

export const VALID_CAPI_PROVIDERS: readonly CapiProvider[] = [
  "meta_v20",
  "google_ads_v17",
  "tiktok_v1_3",
];

export function isCapiProvider(value: unknown): value is CapiProvider {
  return (
    typeof value === "string" &&
    (VALID_CAPI_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Normalizes and SHA-256 hashes a PII match key (email, phone, etc.)
 * so zero raw PII is ever stored or transmitted to ad platforms.
 */
export function hashCapiMatchKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export interface BuildVersionedCapiPayloadParams {
  provider: CapiProvider;
  pixelId: string;
  eventName: string;
  eventId: string;
  valueCents: number;
  currency: string;
  email?: string;
  phone?: string;
  clickId?: string;
}

export interface HashedCapiUserData {
  em?: string;
  ph?: string;
}

export interface VersionedCapiEnvelope {
  provider: CapiProvider;
  schemaVersion: string;
  hashedUserData: HashedCapiUserData;
  emqScore: number;
  payload: Record<string, unknown>;
}

/**
 * Builds a versioned, PII-safe CAPI dispatch envelope for Meta v20,
 * Google Ads v17, or TikTok v1.3. Raw email/phone values are hashed via
 * SHA-256 and never included in the output payload.
 */
export function buildVersionedCapiPayload(
  params: BuildVersionedCapiPayloadParams,
): VersionedCapiEnvelope {
  const schemaVersion = PROVIDER_SCHEMA_VERSIONS[params.provider];
  const hashedUserData: HashedCapiUserData = {};

  if (typeof params.email === "string" && params.email.trim().length > 0) {
    hashedUserData.em = hashCapiMatchKey(params.email);
  }
  if (typeof params.phone === "string" && params.phone.trim().length > 0) {
    const normalizedPhone = params.phone.replace(/[^\d+]/g, "");
    if (normalizedPhone.length > 0) {
      hashedUserData.ph = hashCapiMatchKey(normalizedPhone);
    }
  }

  const trimmedClickId =
    typeof params.clickId === "string" && params.clickId.trim().length > 0
      ? params.clickId.trim()
      : undefined;

  let emqRaw = 0;
  if (hashedUserData.em) emqRaw += 3.0;
  if (hashedUserData.ph) emqRaw += 2.5;
  if (trimmedClickId) emqRaw += 3.0;
  if (params.eventId.trim().length > 0) emqRaw += 1.0;
  if (params.valueCents >= 0 && params.currency.trim().length > 0) {
    emqRaw += 0.5;
  }
  const emqScore = Math.min(10, Math.max(0, Math.round(emqRaw * 10) / 10));

  const currencyCode = params.currency.trim().toUpperCase();
  const monetaryValue = Math.round(params.valueCents) / 100;
  const eventTimeUnix = Math.floor(Date.now() / 1000);

  let payload: Record<string, unknown>;

  if (params.provider === "meta_v20") {
    const userData: Record<string, unknown> = {};
    if (hashedUserData.em) userData.em = [hashedUserData.em];
    if (hashedUserData.ph) userData.ph = [hashedUserData.ph];
    if (trimmedClickId) userData.fbc = trimmedClickId;

    payload = {
      schema_version: schemaVersion,
      pixel_id: params.pixelId,
      data: [
        {
          event_name: params.eventName,
          event_id: params.eventId,
          event_time: eventTimeUnix,
          action_source: "website",
          user_data: userData,
          custom_data: {
            currency: currencyCode,
            value: monetaryValue,
          },
        },
      ],
    };
  } else if (params.provider === "google_ads_v17") {
    const userIdentifiers: Array<Record<string, string>> = [];
    if (hashedUserData.em) {
      userIdentifiers.push({ hashedEmail: hashedUserData.em });
    }
    if (hashedUserData.ph) {
      userIdentifiers.push({ hashedPhoneNumber: hashedUserData.ph });
    }

    payload = {
      schema_version: schemaVersion,
      conversionAction: params.pixelId,
      orderId: params.eventId,
      conversionEventName: params.eventName,
      conversionValue: monetaryValue,
      currencyCode,
      ...(trimmedClickId ? { gclid: trimmedClickId } : {}),
      userIdentifiers,
    };
  } else {
    const user: Record<string, string> = {};
    if (hashedUserData.em) user.email = hashedUserData.em;
    if (hashedUserData.ph) user.phone = hashedUserData.ph;
    if (trimmedClickId) user.ttclid = trimmedClickId;

    payload = {
      schema_version: schemaVersion,
      event_source: "web",
      event_source_id: params.pixelId,
      data: [
        {
          event: params.eventName,
          event_id: params.eventId,
          event_time: eventTimeUnix,
          user,
          properties: {
            currency: currencyCode,
            value: monetaryValue,
          },
        },
      ],
    };
  }

  return {
    provider: params.provider,
    schemaVersion,
    hashedUserData,
    emqScore,
    payload,
  };
}

export interface CapiDispatchSignatureParams {
  tenantId: string;
  pipelineKey: string;
  eventId: string;
  signingSecret: string;
}

function buildCanonicalEnvelopeMessage(
  tenantId: string,
  pipelineKey: string,
  eventId: string,
): string {
  return `${tenantId}|${pipelineKey}|${eventId}`;
}

/**
 * Signs a CAPI dispatch envelope with HMAC-SHA256.
 */
export function signCapiDispatchEnvelope(
  params: CapiDispatchSignatureParams,
): string {
  const message = buildCanonicalEnvelopeMessage(
    params.tenantId,
    params.pipelineKey,
    params.eventId,
  );
  return createHmac("sha256", params.signingSecret)
    .update(message, "utf8")
    .digest("hex");
}

export interface VerifyCapiDispatchEnvelopeParams
  extends CapiDispatchSignatureParams {
  signature: string;
}

/**
 * Verifies a CAPI dispatch envelope HMAC-SHA256 signature using constant-time comparison.
 */
export function verifyCapiDispatchEnvelope(
  params: VerifyCapiDispatchEnvelopeParams,
): boolean {
  if (!params.signature || typeof params.signature !== "string") {
    return false;
  }
  const expected = signCapiDispatchEnvelope({
    tenantId: params.tenantId,
    pipelineKey: params.pipelineKey,
    eventId: params.eventId,
    signingSecret: params.signingSecret,
  });
  const providedBuf = Buffer.from(params.signature, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}
