import type { WorkspaceProps } from "@/lib/types";
import { getPlanDetails } from "@dub/utils";

export const billingTiers = ["free", "pro", "business", "agency"] as const;
export type BillingTier = (typeof billingTiers)[number];

export function billingLimits(plan: BillingTier) {
  const { limits } = getPlanDetails({ plan });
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
