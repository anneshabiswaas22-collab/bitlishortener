import { DubApiError } from "@/lib/api/errors";
import { parseRequestBody } from "@/lib/api/utils";
import { withWorkspace } from "@/lib/auth";
import { pixelSchema } from "@/lib/pixels/config";
import { getPixelLimit } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";

export const DELETE = withWorkspace(
  async ({ workspace, params, headers }) => {
    const result = await prisma.pixel.deleteMany({
      where: { id: params.pixelId, projectId: workspace.id },
    });
    if (!result.count)
      throw new DubApiError({ code: "not_found", message: "Pixel not found." });
    return new Response(null, { status: 204, headers });
  },
  { requiredPermissions: ["workspaces.write"] },
);

export const PATCH = withWorkspace(
  async ({ req, workspace, params, headers }) => {
    if (!getPixelLimit(workspace.plan))
      throw new DubApiError({
        code: "forbidden",
        message: "Upgrade to Pro to edit retargeting pixels.",
      });
    const data = pixelSchema.parse(await parseRequestBody(req));
    try {
      const result = await prisma.pixel.updateMany({
        where: { id: params.pixelId, projectId: workspace.id },
        data,
      });
      if (!result.count)
        throw new DubApiError({
          code: "not_found",
          message: "Pixel not found.",
        });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new DubApiError({
          code: "conflict",
          message: "This pixel already exists in the workspace.",
        });
      throw error;
    }
    return new Response(null, { status: 204, headers });
  },
  { requiredPermissions: ["workspaces.write"] },
);
