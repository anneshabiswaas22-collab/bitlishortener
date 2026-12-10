import { DubApiError } from "@/lib/api/errors";
import { getPixelLimit } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { PixelTag } from "./config";

export async function createWorkspacePixel(
  projectId: string,
  data: PixelTag & { name: string },
) {
  try {
    return await prisma.$transaction(async (tx) => {
      // Serialize all creates in this workspace, including concurrent requests for its last slot.
      const [workspace] = await tx.$queryRaw<
        { plan: string }[]
      >`SELECT plan FROM Project WHERE id = ${projectId} FOR UPDATE`;
      const limit = getPixelLimit(workspace?.plan);
      if (!limit || (await tx.pixel.count({ where: { projectId } })) >= limit)
        throw new DubApiError({
          code: "forbidden",
          message: limit
            ? `This workspace has reached its limit of ${limit} pixels.`
            : "Upgrade to Pro to add retargeting pixels.",
        });
      return tx.pixel.create({ data: { projectId, ...data } });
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
}
