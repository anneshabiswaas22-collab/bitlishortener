import { DubApiError } from "@/lib/api/errors";
import { parseRequestBody } from "@/lib/api/utils";
import { withWorkspace } from "@/lib/auth";
import { buildBusinessDestination } from "@/lib/links/business-templates";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import { NextResponse } from "next/server";

// Generate a destination. The regular link-creation API owns quotas and persistence.
export const POST = withWorkspace(
  async ({ req, workspace, headers }) => {
    if (!getPlanCapabilities(workspace.plan).canUseBusinessLinkTemplates) {
      throw new DubApiError({
        code: "forbidden",
        message: "Upgrade to Pro to use business link templates.",
      });
    }
    const url = buildBusinessDestination(await parseRequestBody(req));
    return NextResponse.json({ url }, { headers });
  },
  { requiredPermissions: ["links.write"] },
);
