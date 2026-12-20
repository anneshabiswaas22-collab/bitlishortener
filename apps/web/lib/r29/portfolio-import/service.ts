import { createHash } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export type ImportSourcePlatform = "bitly" | "rebrandly" | "dub" | "csv";

export interface ImportLinkEntry {
  slug: string;
  destinationUrl: string;
  customDomain?: string;
}

export interface SlugConflict {
  slug: string;
  reason: "duplicate_in_batch" | "collides_with_existing";
  suggestedSlug: string;
}

export interface PortfolioImportPlan {
  sourcePlatform: ImportSourcePlatform;
  totalLinks: number;
  acceptedLinks: number;
  conflictCount: number;
  conflicts: SlugConflict[];
  manifestSha256: string;
  dnsCutoverSteps: string[];
}

export function planZeroDowntimePortfolioImport(params: {
  sourcePlatform: ImportSourcePlatform;
  links: readonly ImportLinkEntry[];
  existingSlugs: readonly string[];
}): PortfolioImportPlan {
  const existing = new Set(
    params.existingSlugs.map((s) => s.trim().toLowerCase()),
  );
  const seen = new Set<string>();
  const conflicts: SlugConflict[] = [];
  const accepted: ImportLinkEntry[] = [];

  for (const entry of params.links) {
    const slug = entry.slug.trim().toLowerCase();
    if (!slug) continue;
    if (seen.has(slug)) {
      conflicts.push({
        slug,
        reason: "duplicate_in_batch",
        suggestedSlug: `${slug}-dup-${conflicts.length + 1}`,
      });
    } else if (existing.has(slug)) {
      conflicts.push({
        slug,
        reason: "collides_with_existing",
        suggestedSlug: `${slug}-imported-${conflicts.length + 1}`,
      });
    } else {
      seen.add(slug);
      accepted.push({
        slug,
        destinationUrl: entry.destinationUrl.trim(),
        customDomain: entry.customDomain?.trim(),
      });
    }
  }

  const manifestSha256 = createHash("sha256")
    .update(
      canonicalJson({
        sourcePlatform: params.sourcePlatform,
        accepted,
        conflicts,
      }),
      "utf8",
    )
    .digest("hex");

  const dnsCutoverSteps = [
    "Pre-stage all imported slugs and destination URLs while legacy DNS remains active.",
    "Verify TLS certificate issuance on target custom domain via TXT challenge.",
    "Lower legacy CNAME TTL to 60s before cutover.",
    "Flip CNAME record to BitliShortener edge target and monitor 404 rate (<0.1%).",
  ];

  return {
    sourcePlatform: params.sourcePlatform,
    totalLinks: params.links.length,
    acceptedLinks: accepted.length,
    conflictCount: conflicts.length,
    conflicts,
    manifestSha256,
    dnsCutoverSteps,
  };
}
