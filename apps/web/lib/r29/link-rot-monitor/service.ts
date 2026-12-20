export interface LinkRotEvaluation {
  healthy: boolean;
  rerouted: boolean;
  activeDestinationUrl: string;
  shouldRetryWithBrowserUa: boolean;
  status: "healthy" | "waf_recheck" | "rerouted_fallback";
  reason: string;
}

/**
 * Evaluates a scheduled HEAD probe result for link-rot and auto-routes to fallback on 404/410/5xx.
 * On 403, triggers a browser-UA retry check before declaring dead (mitigates WAF false positives).
 */
export function evaluateLinkRotProbe(params: {
  primaryUrl: string;
  fallbackUrl: string;
  httpStatus: number;
  browserUaRetryStatus?: number;
}): LinkRotEvaluation {
  if (params.httpStatus >= 200 && params.httpStatus < 400) {
    return {
      healthy: true,
      rerouted: false,
      activeDestinationUrl: params.primaryUrl,
      shouldRetryWithBrowserUa: false,
      status: "healthy",
      reason: `Primary URL responded HTTP ${params.httpStatus}.`,
    };
  }

  if (params.httpStatus === 403 && params.browserUaRetryStatus === undefined) {
    return {
      healthy: true,
      rerouted: false,
      activeDestinationUrl: params.primaryUrl,
      shouldRetryWithBrowserUa: true,
      status: "waf_recheck",
      reason:
        "HTTP 403 detected; scheduling browser-UA retry to rule out WAF block.",
    };
  }

  const effectiveStatus =
    params.httpStatus === 403 && params.browserUaRetryStatus !== undefined
      ? params.browserUaRetryStatus
      : params.httpStatus;

  if (effectiveStatus >= 200 && effectiveStatus < 400) {
    return {
      healthy: true,
      rerouted: false,
      activeDestinationUrl: params.primaryUrl,
      shouldRetryWithBrowserUa: false,
      status: "healthy",
      reason: `Browser-UA retry succeeded with HTTP ${effectiveStatus}.`,
    };
  }

  return {
    healthy: false,
    rerouted: true,
    activeDestinationUrl: params.fallbackUrl,
    shouldRetryWithBrowserUa: false,
    status: "rerouted_fallback",
    reason: `Dead destination (HTTP ${effectiveStatus}); auto-routed traffic to fallback URL.`,
  };
}
