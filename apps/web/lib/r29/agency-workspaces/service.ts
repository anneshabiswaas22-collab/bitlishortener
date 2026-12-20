export type AgencyBillingTier = "agency_199" | "agency_499";

export interface UnifiedAgencyBillResult {
  billingTier: AgencyBillingTier;
  baseCents: number;
  overageClients: number;
  overageCents: number;
  totalMonthlyCents: number;
}

export interface ClientIsolationBoundaryResult {
  isolated: boolean;
  normalizedClientIds: string[];
  violations: string[];
}

const BILLING_TIER_PRICING: Record<
  AgencyBillingTier,
  { baseCents: number; includedClients: number; overageUnitCents: number }
> = {
  agency_199: {
    baseCents: 19900,
    includedClients: 15,
    overageUnitCents: 1500,
  },
  agency_499: {
    baseCents: 49900,
    includedClients: 50,
    overageUnitCents: 1000,
  },
};

export function computeUnifiedAgencyBill(input: {
  billingTier: AgencyBillingTier;
  clientCount: number;
}): UnifiedAgencyBillResult {
  const pricing = BILLING_TIER_PRICING[input.billingTier];
  if (!pricing) {
    throw new Error(
      `Unsupported agency billing tier: ${String(input.billingTier)}`,
    );
  }
  if (!Number.isInteger(input.clientCount) || input.clientCount < 0) {
    throw new Error("clientCount must be a non-negative integer.");
  }

  const overageClients = Math.max(
    0,
    input.clientCount - pricing.includedClients,
  );
  const overageCents = overageClients * pricing.overageUnitCents;
  const totalMonthlyCents = pricing.baseCents + overageCents;

  return {
    billingTier: input.billingTier,
    baseCents: pricing.baseCents,
    overageClients,
    overageCents,
    totalMonthlyCents,
  };
}

export function verifyClientIsolationBoundary(input: {
  parentTenantId: string;
  clientTenantIds: string[];
}): ClientIsolationBoundaryResult {
  const parentTenantId = input.parentTenantId.trim();
  const seen = new Set<string>();
  const normalizedClientIds: string[] = [];
  const violations: string[] = [];

  for (const rawClientId of input.clientTenantIds) {
    const clientId = rawClientId.trim();
    if (!clientId) {
      violations.push("Blank client tenant ID is not allowed.");
      continue;
    }
    if (parentTenantId && clientId === parentTenantId) {
      violations.push(
        `Parent tenant ID "${parentTenantId}" cannot be mixed as a sub-client ID.`,
      );
      continue;
    }
    if (seen.has(clientId)) {
      violations.push(
        `Duplicate client tenant ID "${clientId}" is not allowed.`,
      );
      continue;
    }
    seen.add(clientId);
    normalizedClientIds.push(clientId);
  }

  return {
    isolated: violations.length === 0,
    normalizedClientIds,
    violations,
  };
}
