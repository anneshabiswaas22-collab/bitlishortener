import { createHash } from "node:crypto";

export interface BiClickEventInput {
  clickId: string;
  rawSessionId: string;
  utmSource: string;
  utmCampaign: string;
  revenueCents: number;
  cacCents: number;
}

export interface PosthogAttributedEvent {
  clickId: string;
  distinctIdHash: string;
  utmSource: string;
  utmCampaign: string;
  revenueCents: number;
}

export interface BiAttributionAggregation {
  dedupedCount: number;
  duplicatesDropped: number;
  totalRevenueCents: number;
  totalCacCents: number;
  ltvCacRatio: number;
  posthogEvents: PosthogAttributedEvent[];
}

export function anonymizeSessionId(
  tenantId: string,
  rawSessionId: string,
): string {
  return createHash("sha256")
    .update(`${tenantId}:${rawSessionId}`, "utf8")
    .digest("hex");
}

export function dedupeAndAggregateBiEvents(params: {
  tenantId: string;
  events: readonly BiClickEventInput[];
}): BiAttributionAggregation {
  const seenClickIds = new Set<string>();
  const posthogEvents: PosthogAttributedEvent[] = [];

  let duplicatesDropped = 0;
  let totalRevenueCents = 0;
  let totalCacCents = 0;

  for (const event of params.events) {
    const clickId = event.clickId.trim();
    if (seenClickIds.has(clickId)) {
      duplicatesDropped += 1;
      continue;
    }

    seenClickIds.add(clickId);
    const revenueCents = Number.isFinite(event.revenueCents)
      ? event.revenueCents
      : 0;
    const cacCents = Number.isFinite(event.cacCents) ? event.cacCents : 0;

    totalRevenueCents += revenueCents;
    totalCacCents += cacCents;

    posthogEvents.push({
      clickId,
      distinctIdHash: anonymizeSessionId(params.tenantId, event.rawSessionId),
      utmSource: event.utmSource,
      utmCampaign: event.utmCampaign,
      revenueCents,
    });
  }

  const dedupedCount = posthogEvents.length;
  const ltvCacRatio =
    totalCacCents > 0
      ? Number((totalRevenueCents / totalCacCents).toFixed(4))
      : 0;

  return {
    dedupedCount,
    duplicatesDropped,
    totalRevenueCents,
    totalCacCents,
    ltvCacRatio,
    posthogEvents,
  };
}
