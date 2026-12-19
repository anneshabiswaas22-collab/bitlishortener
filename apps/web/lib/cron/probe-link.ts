import { isWebDestination } from "@/lib/api/links/health";
import { safeFetchNode } from "@/lib/api/safe-fetch-node";
import type { Link } from "@prisma/client";

export type ProbeResult = Pick<Link, "healthStatus" | "lastStatusCode">;

async function requestStatus(url: string, method: "HEAD" | "GET") {
  try {
    // One deadline per attempt, including DNS and all validated redirects.
    const response = await safeFetchNode(
      url,
      {
        method,
        headers: { "User-Agent": "BitliShortener-LinkMonitor/1.0" },
      },
      { timeoutMs: 3500, maxRedirects: 5 },
    );
    await response.body?.cancel().catch(() => undefined);
    return response.status;
  } catch {
    // Do not log user-supplied URLs, which can contain access tokens.
    return null;
  }
}

export async function probeLink(url: string): Promise<ProbeResult> {
  if (!isWebDestination(url))
    return { healthStatus: "unknown", lastStatusCode: null };
  let status = await requestStatus(url, "HEAD");
  if (!status || status >= 400) {
    // Some origins reject HEAD or serve a different status to GET. A visitor
    // request is the retry and the deciding observation for an HTTP failure.
    await new Promise((resolve) => setTimeout(resolve, 200));
    status = await requestStatus(url, "GET");
  }
  return {
    healthStatus: !status
      ? "unreachable"
      : status >= 400
        ? "broken"
        : "healthy",
    lastStatusCode: status,
  };
}
