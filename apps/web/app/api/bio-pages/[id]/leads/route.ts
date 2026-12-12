import { DubApiError } from "@/lib/api/errors";
import { missingPage, withBioPages } from "@/lib/bio/manage";
import { prisma } from "@/lib/prisma";
import * as z from "zod/v4";

export const GET = withBioPages(
  ["links.write", "customers.read"],
  async ({ workspace, params, searchParams, headers, token }) => {
    // Keep captured email addresses out of integration/API request logs.
    if (token)
      throw new DubApiError({
        code: "forbidden",
        message: "View signups in the workspace dashboard.",
      });
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(1000000)
      .default(1)
      .parse(searchParams.page);
    const result = await prisma.bioPage.findFirst({
      where: { projectId: workspace.id, id: params.id },
      select: {
        leads: {
          select: { id: true, email: true, blockLabel: true, createdAt: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * 25,
          take: 26,
        },
      },
    });
    if (!result) missingPage();
    headers?.set("Cache-Control", "private, no-store");
    return Response.json(
      { leads: result.leads.slice(0, 25), hasMore: result.leads.length > 25 },
      { headers },
    );
  },
);
