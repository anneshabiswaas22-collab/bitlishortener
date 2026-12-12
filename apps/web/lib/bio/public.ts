import { getPlanCapabilities } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import { bioHost, handlePattern } from "./handle";

export async function getPublicBio(
  headers: Pick<Headers, "get">,
  handle: string,
  blockId?: string,
) {
  const slug = bioHost(headers);
  if (!slug || !handlePattern.test(handle)) return null;

  const domain = await prisma.domain.findUnique({
    where: { slug, verified: true, archived: false },
    select: {
      projectId: true,
      project: { select: { disabledAt: true, plan: true } },
      bioPages: {
        where: { handle, published: true },
        select: {
          id: true,
          projectId: true,
          handle: true,
          name: true,
          bio: true,
          theme: true,
          rounded: true,
          blocks: {
            where: { id: blockId },
            orderBy: { position: "asc" },
            select: { id: true, type: true, title: true, url: !!blockId },
          },
        },
      },
    },
  });
  if (
    !domain?.project ||
    domain.project.disabledAt ||
    !getPlanCapabilities(domain.project.plan).canPublishBioPages
  )
    return null;

  // A domain transfer must never expose the previous owner's pages or leads.
  return (
    domain.bioPages.find((page) => page.projectId === domain.projectId) ?? null
  );
}

// One atomic statement avoids the read-before-write of emulated Prisma
// relations, which can lose concurrent traffic on MariaDB.
export function countBlockAction(
  db: Pick<typeof prisma, "$executeRaw">,
  block: { id: string; pageId: string },
) {
  return db.$executeRaw`UPDATE BioBlock SET clicks = clicks + 1
    WHERE id = ${block.id} AND pageId = ${block.pageId}`;
}
