import { createHash, timingSafeEqual } from "node:crypto";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";
import {
  canonicalJson,
  decryptSecretAes256Gcm,
  encryptSecretAes256Gcm,
  type EncryptedSecretPayload,
} from "../shared/resilience";

export type TaxFormType = "W-9" | "W-8BEN" | "W-8BEN-E";
export type PayoutRail = "stripe_connect" | "wise" | "ach" | "sepa";
export type PayoutStatus =
  | "scheduled"
  | "processing"
  | "paid"
  | "failed_retry"
  | "canceled";

const ALLOWED_PAYOUT_TRANSITIONS: Record<
  PayoutStatus,
  readonly PayoutStatus[]
> = {
  scheduled: ["processing", "canceled"],
  processing: ["paid", "failed_retry"],
  failed_retry: ["processing", "canceled"],
  paid: [],
  canceled: [],
};

const RAIL_FALLBACK_ORDER: Record<PayoutRail, readonly PayoutRail[]> = {
  stripe_connect: ["wise", "ach", "sepa"],
  wise: ["stripe_connect", "sepa", "ach"],
  ach: ["stripe_connect", "wise"],
  sepa: ["wise", "stripe_connect"],
};

export function isValidPayoutTransition(
  from: PayoutStatus,
  to: PayoutStatus,
): boolean {
  if (from === to) return true;
  return ALLOWED_PAYOUT_TRANSITIONS[from].includes(to);
}

export function maskTaxTin(plaintextTin: string): string {
  const digits = plaintextTin.replace(/[^A-Za-z0-9]/g, "");
  if (digits.length < 4) {
    return "***";
  }
  return `***-**-${digits.slice(-4)}`;
}

export interface EncryptedTaxTinRecord {
  taxFormType: TaxFormType;
  maskedTin: string;
  tinSha256: string;
  encrypted: EncryptedSecretPayload;
}

export function encryptTaxTinRecord(params: {
  taxFormType: TaxFormType;
  plaintextTin: string;
  signingSecret: string;
}): EncryptedTaxTinRecord {
  const trimmed = params.plaintextTin.trim();
  if (trimmed.length < 4) {
    throw new Error("Tax TIN must contain at least 4 characters.");
  }
  return {
    taxFormType: params.taxFormType,
    maskedTin: maskTaxTin(trimmed),
    tinSha256: createHash("sha256").update(trimmed, "utf8").digest("hex"),
    encrypted: encryptSecretAes256Gcm(trimmed, params.signingSecret),
  };
}

export function decryptTaxTinRecord(
  record: EncryptedTaxTinRecord,
  signingSecret: string,
): string {
  return decryptSecretAes256Gcm(record.encrypted, signingSecret);
}

export interface MultiRailFallbackPlan {
  primaryRail: PayoutRail;
  fallbackRails: PayoutRail[];
  selectedRail: PayoutRail;
  r20DispatchId: string;
  r20Signature: string;
}

export function buildR20PayoutDispatchPlan(params: {
  tenantId: string;
  payoutKey: string;
  partnerId: string;
  primaryRail: PayoutRail;
  failedRails?: PayoutRail[];
  currency: string;
  amountCents: number;
  signingSecret: string;
}): MultiRailFallbackPlan {
  const failed = new Set<PayoutRail>(params.failedRails ?? []);
  const candidates: PayoutRail[] = [
    params.primaryRail,
    ...RAIL_FALLBACK_ORDER[params.primaryRail],
  ];
  const selectedRail =
    candidates.find((rail) => !failed.has(rail)) ?? params.primaryRail;
  const fallbackRails = candidates.filter((r) => r !== selectedRail);

  const canonical = canonicalJson({
    tenantId: params.tenantId,
    payoutKey: params.payoutKey,
    partnerId: params.partnerId,
    selectedRail,
    currency: params.currency.toUpperCase(),
    amountCents: params.amountCents,
  });
  const r20DispatchId = `r20_pay_${createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex")
    .slice(0, 16)}`;
  const r20Signature = signPayloadHmacSha256(canonical, params.signingSecret);

  return {
    primaryRail: params.primaryRail,
    fallbackRails,
    selectedRail,
    r20DispatchId,
    r20Signature,
  };
}

export function verifyR20PayoutSignature(params: {
  tenantId: string;
  payoutKey: string;
  partnerId: string;
  selectedRail: PayoutRail;
  currency: string;
  amountCents: number;
  signature: string;
  signingSecret: string;
}): boolean {
  const canonical = canonicalJson({
    tenantId: params.tenantId,
    payoutKey: params.payoutKey,
    partnerId: params.partnerId,
    selectedRail: params.selectedRail,
    currency: params.currency.toUpperCase(),
    amountCents: params.amountCents,
  });
  const expected = signPayloadHmacSha256(canonical, params.signingSecret);
  const sigBuf = Buffer.from(params.signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return timingSafeEqual(sigBuf, expBuf);
}
