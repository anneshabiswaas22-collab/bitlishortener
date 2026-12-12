import { parseRequestBody } from "@/lib/api/utils";
import {
  deletePage,
  missingPage,
  pageDetails,
  savePage,
  withBioPages,
} from "@/lib/bio/manage";
import { updateSchema, versionSchema } from "@/lib/bio/schema";
import { prisma } from "@/lib/prisma";

export const GET = withBioPages(
  ["links.read", "analytics.read"],
  async ({ workspace, params, headers }) => {
    const page = await prisma.bioPage.findFirst({
      where: { projectId: workspace.id, id: params.id },
      include: pageDetails,
    });
    if (!page) missingPage();
    return Response.json(page, { headers });
  },
);

export const PUT = withBioPages(
  ["links.write", "domains.read", "analytics.read"],
  async ({ workspace, req, params, headers }) => {
    const { version, ...input } = updateSchema.parse(
      await parseRequestBody(req),
    );
    return Response.json(
      await savePage(workspace.id, input, { id: params.id, version }),
      { headers },
    );
  },
);

export const DELETE = withBioPages(
  ["links.write"],
  async ({ workspace, params, searchParams }) => {
    await deletePage(
      workspace.id,
      params.id,
      versionSchema.parse(Number(searchParams.version)),
    );
    return new Response(null, { status: 204 });
  },
);
