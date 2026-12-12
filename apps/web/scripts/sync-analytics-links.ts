import { includeTags } from "@/lib/api/links/include-tags";
import { prisma } from "@/lib/prisma";
import { tb } from "@/lib/tinybird/client";
import { recordLink } from "@/lib/tinybird/record-link";

// Seed the link dimensions for deployments switching an existing MySQL app.
// Run before redirect traffic is switched over. Event history is independent.
async function syncLinks() {
  if (tb.name !== "postgres")
    throw new Error("Set ANALYTICS_PROVIDER=postgres before syncing");
  let after: string | undefined;
  let count = 0;
  for (;;) {
    const links = await prisma.link.findMany({
      where: after ? { id: { gt: after } } : {},
      orderBy: { id: "asc" },
      take: 500,
      include: includeTags,
    });
    if (!links.length) break;
    await recordLink(links);
    after = links[links.length - 1].id;
    count += links.length;
  }
  console.log(`Synced ${count} links to Postgres analytics.`);
}

syncLinks()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
