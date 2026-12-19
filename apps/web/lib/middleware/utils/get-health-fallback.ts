import { CHECK_INTERVAL_MS, validHealthFallback } from "@/lib/api/links/health";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import type { RedisLinkProps } from "@/lib/types";

// Redis holds the opt-in only. Read live state for opted-in links so recovery,
// editing the destination and downgrades do not depend on cache expiration.
export async function getHealthFallback(
  link: RedisLinkProps,
  domain: string,
  key: string,
) {
  if (
    !link.fallbackOnFailure ||
    !link.projectId ||
    !link.url ||
    !link.expiredUrl
  )
    return;
  const now = Date.now();
  const current = await prisma.link
    .findUnique({
      where: { id: link.id },
      select: {
        domain: true,
        projectId: true,
        url: true,
        archived: true,
        disabledAt: true,
        expiresAt: true,
        fallbackOnFailure: true,
        expiredUrl: true,
        healthStatus: true,
        lastCheckedAt: true,
        project: { select: { plan: true, disabledAt: true } },
      },
    })
    .catch(() => null);
  if (
    !current ||
    current.domain !== domain ||
    current.projectId !== link.projectId ||
    current.url !== link.url ||
    !current.project ||
    current.project.disabledAt ||
    !getPlanCapabilities(current.project.plan).canMonitorLinks ||
    current.disabledAt ||
    current.archived ||
    (current.expiresAt && current.expiresAt.getTime() <= now) ||
    !current.fallbackOnFailure ||
    current.healthStatus !== "broken" ||
    !current.lastCheckedAt ||
    now - current.lastCheckedAt.getTime() > 2 * CHECK_INTERVAL_MS ||
    !validHealthFallback({
      domain,
      key,
      url: current.url,
      expiredUrl: current.expiredUrl,
    })
  )
    return;
  return current.expiredUrl;
}
