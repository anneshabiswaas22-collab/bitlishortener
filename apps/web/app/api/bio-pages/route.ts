import { parseRequestBody } from "@/lib/api/utils";
import { savePage, withBioPages } from "@/lib/bio/manage";
import { bioSchema } from "@/lib/bio/schema";
import { prisma } from "@/lib/prisma";

export const GET = withBioPages(
  ["links.read", "domains.read"],
  async ({ workspace, headers }) => {
    const projectId = workspace.id;
    const [pages, domains] = await Promise.all([
      prisma.bioPage.findMany({
        where: { projectId },
        select: {
          id: true,
          name: true,
          handle: true,
          domainId: true,
          published: true,
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.domain.findMany({
        where: { projectId, verified: true, archived: false },
        select: { id: true, slug: true },
        orderBy: [{ primary: "desc" }, { slug: "asc" }],
      }),
    ]);
    return Response.json({ pages, domains }, { headers });
  },
);

export const POST = withBioPages(
  ["links.write", "domains.read", "analytics.read"],
  async ({ workspace, req, headers }) => {
    const input = bioSchema.parse(await parseRequestBody(req));
    return Response.json(await savePage(workspace.id, input), {
      headers,
      status: 201,
    });
  },
);
