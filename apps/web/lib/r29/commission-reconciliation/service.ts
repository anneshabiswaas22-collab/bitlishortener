import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export interface ReconciliationEntry {
  partnerId: string;
  expectedCents: number;
  settledCents: number;
}

export interface CommissionReconciliationReport {
  periodKey: string;
  expectedTotalCents: number;
  settledTotalCents: number;
  discrepancyCents: number;
  balanced: boolean;
  discrepancies: Array<{
    partnerId: string;
    expectedCents: number;
    settledCents: number;
    deltaCents: number;
  }>;
  ledgerChainHash: string;
  attestationSig: string;
}

export function reconcileCommissionLedger(params: {
  tenantId: string;
  periodKey: string;
  previousChainHash: string;
  entries: readonly ReconciliationEntry[];
  signingSecret: string;
}): CommissionReconciliationReport {
  let expectedTotalCents = 0;
  let settledTotalCents = 0;
  const discrepancies: CommissionReconciliationReport["discrepancies"] = [];

  for (const entry of params.entries) {
    expectedTotalCents += entry.expectedCents;
    settledTotalCents += entry.settledCents;
    const deltaCents = entry.settledCents - entry.expectedCents;
    if (deltaCents !== 0) {
      discrepancies.push({
        partnerId: entry.partnerId,
        expectedCents: entry.expectedCents,
        settledCents: entry.settledCents,
        deltaCents,
      });
    }
  }

  const discrepancyCents = settledTotalCents - expectedTotalCents;
  const ledgerChainHash = createHash("sha256")
    .update(
      `${params.previousChainHash}:${canonicalJson({
        tenantId: params.tenantId,
        periodKey: params.periodKey,
        expectedTotalCents,
        settledTotalCents,
        discrepancyCents,
        entries: params.entries,
      })}`,
      "utf8",
    )
    .digest("hex");

  const attestationSig = createHmac("sha256", params.signingSecret)
    .update(`r29-f78:${params.tenantId}:${params.periodKey}:${ledgerChainHash}`)
    .digest("hex");

  return {
    periodKey: params.periodKey,
    expectedTotalCents,
    settledTotalCents,
    discrepancyCents,
    balanced: discrepancyCents === 0 && discrepancies.length === 0,
    discrepancies,
    ledgerChainHash,
    attestationSig,
  };
}

export function verifyReconciliationAttestation(params: {
  tenantId: string;
  periodKey: string;
  ledgerChainHash: string;
  attestationSig: string;
  signingSecret: string;
}): boolean {
  if (!params.attestationSig) return false;
  const expected = createHmac("sha256", params.signingSecret)
    .update(
      `r29-f78:${params.tenantId}:${params.periodKey}:${params.ledgerChainHash}`,
    )
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.attestationSig, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
