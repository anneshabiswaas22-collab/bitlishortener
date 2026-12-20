import { createHash, timingSafeEqual } from "node:crypto";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";
import { canonicalJson } from "../shared/resilience";

export type PaymentProcessor = "stripe" | "paddle" | "razorpay";

export interface NormalizedRevenueEvent {
  processor: PaymentProcessor;
  eventKey: string;
  eventType: "charge.succeeded" | "refund.created" | "dispute.lost";
  currency: string;
  grossAmountCents: number;
  refundedAmountCents: number;
  netAmountCents: number;
  commissionBps: number;
  partnerCommissionCents: number;
  clawbackCents: number;
  reconciliationDigest: string;
}

export function signProcessorWebhookPayload(
  rawPayload: string,
  signingSecret: string,
): string {
  return signPayloadHmacSha256(rawPayload, signingSecret);
}

export function verifyProcessorWebhookSignature(params: {
  rawPayload: string;
  providedSignature: string;
  signingSecret: string;
}): boolean {
  const expected = signPayloadHmacSha256(
    params.rawPayload,
    params.signingSecret,
  );
  const provBuf = Buffer.from(params.providedSignature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (provBuf.length !== expBuf.length) {
    return false;
  }
  return timingSafeEqual(provBuf, expBuf);
}

export function normalizeProcessorRevenueEvent(params: {
  tenantId: string;
  processor: PaymentProcessor;
  eventKey: string;
  eventType: "charge.succeeded" | "refund.created" | "dispute.lost";
  currency: string;
  grossAmountCents: number;
  refundedAmountCents?: number;
  commissionBps?: number;
}): NormalizedRevenueEvent {
  const commissionBps = Math.min(
    5000,
    Math.max(0, params.commissionBps ?? 2000),
  );
  const refunded = Math.min(
    params.grossAmountCents,
    Math.max(
      0,
      params.eventType === "charge.succeeded"
        ? (params.refundedAmountCents ?? 0)
        : (params.refundedAmountCents ?? params.grossAmountCents),
    ),
  );
  const netAmountCents = Math.max(0, params.grossAmountCents - refunded);
  const partnerCommissionCents = Math.round(
    (netAmountCents * commissionBps) / 10_000,
  );
  const clawbackCents = Math.round((refunded * commissionBps) / 10_000);

  const reconciliationDigest = createHash("sha256")
    .update(
      canonicalJson({
        tenantId: params.tenantId,
        processor: params.processor,
        eventKey: params.eventKey,
        eventType: params.eventType,
        currency: params.currency.toUpperCase(),
        netAmountCents,
        clawbackCents,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    processor: params.processor,
    eventKey: params.eventKey,
    eventType: params.eventType,
    currency: params.currency.toUpperCase(),
    grossAmountCents: params.grossAmountCents,
    refundedAmountCents: refunded,
    netAmountCents,
    commissionBps,
    partnerCommissionCents,
    clawbackCents,
    reconciliationDigest,
  };
}
