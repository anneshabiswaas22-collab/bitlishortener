import { withWorkspace } from "@/lib/auth";
import { paddleInvoice } from "@/lib/billing/paddle";
import { prisma } from "@/lib/prisma";
export const GET = withWorkspace(
  async ({ workspace, params }) => {
    if (!/^txn_[a-z0-9]+$/.test(params.invoiceId))
      return new Response(null, { status: 404 });
    const url = await paddleInvoice(
      params.invoiceId,
      async (externalId) =>
        !!(await prisma.billingContract.findFirst({
          where: { provider: "paddle", workspaceId: workspace.id, externalId },
          select: { id: true },
        })),
    );
    return url
      ? new Response(null, {
          status: 302,
          headers: { Location: url, "Cache-Control": "private, no-store" },
        })
      : new Response(null, { status: 404 });
  },
  { requiredPermissions: ["workspaces.read"] },
);
