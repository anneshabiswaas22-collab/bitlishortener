export const handlePattern = /^[a-z0-9][a-z0-9_-]{0,39}$/;

// Custom domains redirect /api/*, so block actions stay under /@handle too.
export function bioRoute(fullKey: string) {
  if (!fullKey.startsWith("@")) return null;
  const [raw, block, ...extra] = fullKey.slice(1).split("/");
  const handle = raw.toLowerCase();
  if (extra.length || !handlePattern.test(handle)) return null;
  if (block === undefined) return `/bio/${handle}`;
  return /^[a-z0-9]{1,40}$/.test(block) ? `/bio/${handle}/${block}` : null;
}

// Both page rendering and block actions must use the request host, never a
// workspace identifier, query parameter or destination supplied by the client.
export function bioHost(headers: Pick<Headers, "get">) {
  return headers
    .get("host")
    ?.toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
}
