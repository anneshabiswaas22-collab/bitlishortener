export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const EXPIRY_WINDOW_MS = 72 * 60 * 60 * 1000;

export const resetDestinationHealth = {
  lastCheckedAt: null,
  lastStatusCode: null,
  healthStatus: "unknown",
  brokenEmailSent: false,
  brokenWebhookSent: false,
} as const;

export const resetExpiryAlerts = {
  expiryEmailSentFor: null,
  expiryWebhookSentFor: null,
} as const;

export function isWebDestination(url: string) {
  try {
    const parsed = new URL(url);
    return (
      ["https:", "http:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function validHealthFallback({
  domain,
  key,
  url,
  expiredUrl,
}: {
  domain: string;
  key: string;
  url: string;
  expiredUrl?: string | null;
}) {
  if (!expiredUrl || !isWebDestination(url) || !isWebDestination(expiredUrl))
    return false;
  const fallback = new URL(expiredUrl);
  const primary = new URL(url);
  fallback.hash = primary.hash = "";
  if (fallback.href === primary.href) return false;
  try {
    const path =
      decodeURIComponent(fallback.pathname).replace(/^\/+|\/+$/g, "") ||
      "_root";
    return (
      fallback.host.toLowerCase() !== domain.toLowerCase() ||
      path.toLowerCase() !== key.toLowerCase()
    );
  } catch {
    return false;
  }
}
