import { withWorkspace } from "@/lib/auth";
import { gateAvailability } from "@/lib/link-gates/accounts";
import { completedUnlocks, unlockCsv } from "@/lib/link-gates/export";
import { getPlanCapabilities, linkGatePlans } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import type { PlanProps } from "@/lib/types";

export const GET = withWorkspace(
  async ({ workspace, token, searchParams, headers }) => {
    const responseHeaders = new Headers(headers);
    responseHeaders.set("Cache-Control", "private, no-store");
    const denied = () =>
      new Response(null, { status: 403, headers: responseHeaders });
    if (token || !getPlanCapabilities(workspace.plan).canGateLinks)
      return denied();
    const availability = gateAvailability(workspace.id);
    if (searchParams.view === "settings")
      return Response.json(availability, { headers: responseHeaders });
    if (workspace.users[0]?.role !== "owner") return denied();
    const format = searchParams.export;
    if (format !== undefined) {
      if (format !== "unlocks" && format !== "leads")
        return new Response(null, { status: 400, headers: responseHeaders });
      responseHeaders.set("Content-Type", "text/csv; charset=utf-8");
      responseHeaders.set(
        "Content-Disposition",
        `attachment; filename="link-${format}.csv"`,
      );
      responseHeaders.set("X-Content-Type-Options", "nosniff");
      return new Response(unlockCsv(workspace.id, format === "leads"), {
        headers: responseHeaders,
      });
    }
    const [leads, unlocks] = await Promise.all(
      [true, false].map((leadsOnly) =>
        prisma.linkUnlock.count({
          where: completedUnlocks(workspace.id, leadsOnly),
        }),
      ),
    );
    return Response.json(
      { ...availability, leads, unlocks },
      { headers: responseHeaders },
    );
  },
  {
    requiredPlan: linkGatePlans as PlanProps[],
    requiredPermissions: ["links.read"],
  },
);
