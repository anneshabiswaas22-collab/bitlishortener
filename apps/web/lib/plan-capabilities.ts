import { WorkspaceProps } from "@/lib/types";

const pixelLimits: Record<string, number> = {
  pro: 3,
  business: 15,
  "business plus": 15,
  "business extra": 15,
  "business max": 15,
  advanced: 50,
  agency: 50,
  enterprise: 50,
};

export function getPixelLimit(plan: string | undefined) {
  return plan && Object.hasOwn(pixelLimits, plan) ? pixelLimits[plan] : 0;
}

// Get the capabilities of a workspace based on the plan
export const getPlanCapabilities = (
  plan: WorkspaceProps["plan"] | undefined | string,
) => {
  return {
    canUseRetargetingPixels: getPixelLimit(plan) > 0,
    canAddFolder: !!plan && !["free"].includes(plan),
    canManageFolderPermissions: !!plan && !["free", "pro"].includes(plan), // default access level is write
    canManageCustomers: !!plan && !["free", "pro"].includes(plan),
    canCreateWebhooks: !!plan && !["free", "pro"].includes(plan),
    canTrackConversions: !!plan && !["free", "pro"].includes(plan),
    canInstallAdvancedIntegrations:
      !!plan && ["enterprise", "advanced"].includes(plan),
    canRequestSlackSupportInvite: !!plan && ["enterprise"].includes(plan),
  };
};
