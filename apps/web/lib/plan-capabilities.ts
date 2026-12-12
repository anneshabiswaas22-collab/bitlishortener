import type { WorkspaceProps } from "@/lib/types";
import { getPlanDetails, TRIAL_LIMITS, type PlanDetails } from "@dub/utils";
import type { PlanPeriod } from "@prisma/client";

export const billingTiers = ["free", "pro", "business", "agency"] as const;
export type BillingTier = (typeof billingTiers)[number];

// Annual workspaces accumulate link, event and AI usage over the full billing year.
export function limitsForCycle(
  base: PlanDetails["limits"],
  period?: PlanPeriod,
  trial = false,
): PlanDetails["limits"] {
  if (trial) return { ...base, ...TRIAL_LIMITS };
  if (period !== "yearly") return base;
  return {
    ...base,
    links: base.links * 12,
    clicks: base.clicks * 12,
    ai: base.ai * 12,
  };
}

export function billingLimits(
  plan: BillingTier,
  period?: PlanPeriod,
  trial = false,
) {
  const limits = limitsForCycle(
    getPlanDetails({ plan }).limits,
    plan === "free" ? undefined : period,
    trial,
  );
  return {
    linksLimit: limits.links,
    usersLimit: limits.users,
    usageLimit: limits.clicks,
    foldersLimit: limits.folders,
    domainsLimit: limits.domains,
    tagsLimit: limits.tags,
    aiLimit: limits.ai,
  };
}

// Get the capabilities of a workspace based on the plan
export const getPlanCapabilities = (
  plan: WorkspaceProps["plan"] | undefined | string,
) => {
  return {
    canAddFolder: !!plan && !["free"].includes(plan),
    canManageFolderPermissions: !!plan && !["free", "pro"].includes(plan), // default access level is write
    canManageCustomers: !!plan && !["free", "pro"].includes(plan),
    canCreateWebhooks: !!plan && !["free", "pro"].includes(plan),
    canTrackConversions: !!plan && !["free", "pro"].includes(plan),
    canInstallAdvancedIntegrations:
      !!plan && ["enterprise", "advanced", "agency"].includes(plan),
    canRequestSlackSupportInvite: !!plan && ["enterprise"].includes(plan),
  };
};
