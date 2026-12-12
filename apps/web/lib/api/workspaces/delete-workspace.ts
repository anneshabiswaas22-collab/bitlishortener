import { getWorkspaceLogoStorageKey } from "@/lib/api/workspaces/workspace-logo";
import { billingConflict } from "@/lib/billing/catalog";
import { manageSubscription } from "@/lib/billing/subscriptions";
import { prisma } from "@/lib/prisma";
import { storage } from "@/lib/storage";
import { WorkspaceProps } from "@/lib/types";
import { APP_DOMAIN_WITH_NGROK } from "@dub/utils";
import { waitUntil } from "@vercel/functions";
import { qstash } from "../../cron";
import { cancelSubscription } from "../../stripe/cancel-subscription";

export async function deleteWorkspace(
  workspace: Pick<WorkspaceProps, "id" | "slug" | "logo" | "stripeId">,
) {
  const contract = await prisma.billingContract.findUnique({
    where: { currentWorkspaceId: workspace.id },
  });
  if (contract?.checkoutId) {
    // Fail before removing any members if the gateway cannot stop future payments.
    await manageSubscription(
      workspace.id,
      contract.status === "pending" ? "abandon" : "cancel",
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Project WHERE id = ${workspace.id} FOR UPDATE`;
    const current = await tx.billingContract.findUnique({
      where: { currentWorkspaceId: workspace.id },
      include: { workspace: { select: { subscriptionCanceledAt: true } } },
    });
    if (current) {
      const staleReservation =
        current.status === "creating" &&
        !current.checkoutId &&
        Date.now() - current.createdAt.getTime() > 120000;
      if (
        !staleReservation &&
        (current.id !== contract?.id ||
          !current.workspace.subscriptionCanceledAt ||
          current.changeToken)
      )
        return billingConflict(
          "Billing is still processing. Try deleting the workspace again after checkout or cancellation finishes.",
        );
      // Stop a delayed checkout response or webhook from reactivating the workspace.
      await tx.billingContract.update({
        where: { id: current.id },
        data: { currentWorkspaceId: null, checkoutUrl: null },
      });
    }
    await tx.project.update({
      where: { id: workspace.id },
      data: { disabledAt: new Date() },
    });
    await tx.projectUsers.deleteMany({ where: { projectId: workspace.id } });
    await tx.user.updateMany({
      where: { defaultWorkspace: workspace.slug },
      data: { defaultWorkspace: null },
    });
    await tx.restrictedToken.deleteMany({ where: { projectId: workspace.id } });
  });

  const logoKey = getWorkspaceLogoStorageKey({
    workspaceId: workspace.id,
    logoUrl: workspace.logo,
  });

  waitUntil(
    Promise.allSettled([
      // Cancel the workspace's Stripe subscription if exists
      workspace.stripeId &&
        cancelSubscription({ customerId: workspace.stripeId }),

      // Delete workspace logo if it's a custom logo stored in R2
      logoKey && storage.delete({ key: logoKey }),

      // Queue the workspace for deletion
      qstash.publishJSON({
        url: `${APP_DOMAIN_WITH_NGROK}/api/cron/workspaces/delete`,
        body: {
          workspaceId: workspace.id,
        },
      }),
    ]),
  );
}
