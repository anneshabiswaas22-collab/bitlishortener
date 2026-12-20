export interface ReferralEdge {
  parentPartnerId: string;
  childPartnerId: string;
}

export interface CycleCheckResult {
  valid: boolean;
  reason?: string;
}

export interface TwoTierSplitResult {
  grossSaleCents: number;
  parentCommissionCents: number;
  childCommissionCents: number;
  totalCommissionCents: number;
}

/**
 * Prevents self-referrals and circular referral graphs (A -> B -> ... -> A).
 */
export function validateSubAffiliateTreeEdge(params: {
  existingEdges: readonly ReferralEdge[];
  parentPartnerId: string;
  childPartnerId: string;
}): CycleCheckResult {
  const parent = params.parentPartnerId.trim();
  const child = params.childPartnerId.trim();

  if (!parent || !child) {
    return {
      valid: false,
      reason: "Both parentPartnerId and childPartnerId are required.",
    };
  }
  if (parent === child) {
    return {
      valid: false,
      reason: "Self-referral cycle detected (parent === child).",
    };
  }

  const adj = new Map<string, string[]>();
  for (const edge of params.existingEdges) {
    const p = edge.parentPartnerId.trim();
    const c = edge.childPartnerId.trim();
    const list = adj.get(p) ?? [];
    list.push(c);
    adj.set(p, list);
  }

  // Adding parent -> child creates a cycle iff parent is already reachable from child.
  const visited = new Set<string>();
  const stack: string[] = [child];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === parent) {
      return {
        valid: false,
        reason: `Circular referral cycle detected: "${parent}" is already reachable from "${child}".`,
      };
    }
    if (visited.has(node)) continue;
    visited.add(node);
    for (const next of adj.get(node) ?? []) {
      stack.push(next);
    }
  }

  return { valid: true };
}

export function computeTwoTierCommissionSplit(params: {
  grossSaleCents: number;
  parentSplitBps: number;
  childSplitBps: number;
}): TwoTierSplitResult {
  const parentCommissionCents = Math.floor(
    (params.grossSaleCents * params.parentSplitBps) / 10_000,
  );
  const childCommissionCents = Math.floor(
    (params.grossSaleCents * params.childSplitBps) / 10_000,
  );
  return {
    grossSaleCents: params.grossSaleCents,
    parentCommissionCents,
    childCommissionCents,
    totalCommissionCents: parentCommissionCents + childCommissionCents,
  };
}
