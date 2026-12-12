import { WorkspaceProps } from "@/lib/types";

// Get the capabilities of a workspace based on the plan
export const getPlanCapabilities = (
  plan: WorkspaceProps["plan"] | undefined | string,
) => {
  return {
    // The analytics store is selected per deployment. Both stores enforce
    // the same history window, including on shared dashboards and exports.
    canViewYearOfAnalytics: !!plan && plan !== "free",
    canViewUnlimitedAnalytics: !!plan && !["free", "pro"].includes(plan),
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
