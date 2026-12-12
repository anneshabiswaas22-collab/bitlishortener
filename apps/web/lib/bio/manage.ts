import { DubApiError } from "@/lib/api/errors";
import type { PermissionAction } from "@/lib/api/rbac/permissions";
import { withWorkspace } from "@/lib/auth";
import { bioPagePlans, getPlanCapabilities } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import type { PlanProps } from "@/lib/types";
import { Prisma } from "@prisma/client";
import type { BioInput } from "./schema";

export function withBioPages(
  requiredPermissions: PermissionAction[],
  handler: Parameters<typeof withWorkspace>[0],
) {
  return withWorkspace(
    async (context) => {
      const { workspace } = context;
      if (
        workspace.disabledAt ||
        !getPlanCapabilities(workspace.plan).canPublishBioPages
      ) {
        throw new DubApiError({
          code: "forbidden",
          message: "Link in bio requires an active Pro or higher workspace.",
        });
      }
      return handler(context);
    },
    { requiredPermissions, requiredPlan: bioPagePlans as PlanProps[] },
  );
}

export const pageDetails = {
  blocks: { orderBy: { position: "asc" } },
  _count: { select: { leads: true } },
} satisfies Prisma.BioPageInclude;

export function missingPage(): never {
  throw new DubApiError({ code: "not_found", message: "Bio page not found." });
}

function stalePage(): never {
  throw new DubApiError({
    code: "conflict",
    message: "This page changed in another tab. Reload it before saving.",
  });
}

// Use a versioned write to serialize concurrent edits, without treating visitor
// clicks as changes to the page content.
export async function savePage(
  projectId: string,
  input: BioInput,
  editing?: { id: string; version: number },
) {
  const { blocks, ...page } = input;
  try {
    return await prisma.$transaction(async (tx) => {
      if (
        page.domainId &&
        !(await tx.domain.findFirst({
          where: {
            id: page.domainId,
            projectId,
            verified: true,
            archived: false,
          },
          select: { id: true },
        }))
      ) {
        throw new DubApiError({
          code: "bad_request",
          message: "Choose a verified, active domain in this workspace.",
        });
      }

      let pageId: string;
      if (editing) {
        pageId = editing.id;
        const changed = await tx.bioPage.updateMany({
          where: { id: pageId, projectId, version: editing.version },
          data: { ...page, version: { increment: 1 } },
        });
        if (!changed.count) {
          if (!(await tx.bioPage.count({ where: { id: pageId, projectId } })))
            missingPage();
          stalePage();
        }
      } else {
        const created = await tx.bioPage.create({
          data: { ...page, projectId },
        });
        pageId = created.id;
      }

      const keep: string[] = [];
      const additions: Prisma.BioBlockCreateManyInput[] = [];
      for (const [position, { id, ...block }] of blocks.entries()) {
        if (!id) {
          additions.push({ ...block, position, pageId });
          continue;
        }
        const result = await tx.bioBlock.updateMany({
          where: { id, pageId, type: block.type },
          data: { position, title: block.title, url: block.url },
        });
        if (!result.count) {
          throw new DubApiError({
            code: "bad_request",
            message: "Unknown block or changed block type.",
          });
        }
        keep.push(id);
      }
      if (editing)
        await tx.bioBlock.deleteMany({
          where: { pageId, id: { notIn: keep } },
        });
      if (additions.length) await tx.bioBlock.createMany({ data: additions });
      return tx.bioPage.findUniqueOrThrow({
        where: { id: pageId },
        include: pageDetails,
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new DubApiError({
        code: "conflict",
        message: "This handle is already taken on that domain.",
      });
    }
    throw error;
  }
}

export async function deletePage(
  projectId: string,
  id: string,
  version: number,
) {
  const result = await prisma.bioPage.deleteMany({
    where: { projectId, id, version },
  });
  if (!result.count) stalePage();
}
