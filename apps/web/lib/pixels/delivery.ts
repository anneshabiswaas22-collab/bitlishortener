import { getPixelLimit } from "@/lib/plan-capabilities";
import { conn } from "@/lib/planetscale/connection";
import { MAX_PIXEL_DELAY, PixelTag, providerPatterns } from "./config";

export async function getActivePixels(linkId: string, workspaceId: string) {
  // Read the live assignment and workspace plan. Cached link metadata is only a fast-path hint.
  const { rows } = await conn.execute<
    PixelTag & { plan: string; delayMs: number; attached: string | null }
  >(
    `
    SELECT p.provider, p.externalId, w.plan, l.pixelDelayMs AS delayMs, a.linkId AS attached
    FROM Link l JOIN Project w ON w.id = l.projectId
    JOIN Pixel p ON p.projectId = w.id
    LEFT JOIN LinkPixel a ON a.pixelId = p.id AND a.linkId = l.id
    WHERE l.id = ? AND l.projectId = ? AND l.pixelDelayMs IS NOT NULL
    ORDER BY p.createdAt, p.id LIMIT 50`,
    [linkId, workspaceId],
  );
  if (!rows.length) return null;
  const limit = getPixelLimit(rows[0].plan);
  const tags = rows
    .slice(0, limit)
    .filter(
      (p) =>
        p.attached === linkId &&
        Object.hasOwn(providerPatterns, p.provider) &&
        providerPatterns[p.provider].test(p.externalId),
    )
    .map(({ provider, externalId }) => ({ provider, externalId }));
  const delayMs = Number(rows[0].delayMs);
  return tags.length &&
    Number.isInteger(delayMs) &&
    delayMs >= 0 &&
    delayMs <= MAX_PIXEL_DELAY
    ? { tags, delayMs }
    : null;
}
