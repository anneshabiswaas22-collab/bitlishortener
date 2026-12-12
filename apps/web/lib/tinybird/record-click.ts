import {
  LOCALHOST_GEO_DATA,
  LOCALHOST_IP,
  capitalize,
  getDomainWithoutWWW,
} from "@dub/utils";
import { EU_COUNTRY_CODES } from "@dub/utils/src/constants/countries";
import { geolocation, ipAddress, waitUntil } from "@vercel/functions";
import { userAgent } from "next/server";
import * as z from "zod/v4";
import { recordClickCache } from "../api/links/record-click-cache";
import { detectBot } from "../middleware/utils/detect-bot";
import { detectQr } from "../middleware/utils/detect-qr";
import { getIdentityHash } from "../middleware/utils/get-identity-hash";
import { redis } from "../upstash";
import { publishLinkClickEvent } from "../upstash/redis-streams/link-click-events";
import { publishWorkspaceClickEvent } from "../upstash/redis-streams/workspace-click-events";
import { clickEventSchemaTB } from "../zod/schemas/clicks";
import { tb } from "./client";

const ingestClick = tb.buildIngestEndpoint({
  datasource: "dub_click_events",
  wait: true,
  event: clickEventSchemaTB.extend({
    identity_hash: z.string(),
    vercel_region: z.string(),
    bot: z.boolean(),
    qr: z.boolean(),
  }),
});

/**
 * Recording clicks with geo, ua, referer and timestamp data
 **/
export async function recordClick({
  req,
  clickId,
  workspaceId,
  linkId,
  domain,
  key,
  url,
  skipRatelimit,
  timestamp,
  referrer,
  trigger = "link",
  shouldCacheClickId,
}: {
  req: Request;
  clickId?: string;
  linkId: string;
  workspaceId?: string;
  domain: string;
  key: string;
  url?: string;
  skipRatelimit?: boolean;
  timestamp?: string;
  referrer?: string;
  trigger?: string;
  shouldCacheClickId?: boolean;
}) {
  if (!clickId) {
    return null;
  }

  const searchParams = new URL(req.url).searchParams;

  // only track the click when there is no `dub-no-track` header or query param
  if (req.headers.has("dub-no-track") || searchParams.has("dub-no-track")) {
    return null;
  }

  const ua = userAgent(req);

  // only do bot checks for non deep link requests (link clicks/qr code scans)
  if (trigger !== "deeplink") {
    const isBot = detectBot(req);

    // don't record clicks from bots
    if (isBot) {
      console.log(`Click not recorded ❌ – Bot detected.`, {
        ua,
        isBot,
      });
      return null;
    }
  }

  const identityHash = await getIdentityHash(req);

  // by default, we deduplicate clicks for a domain + key pair from the same IP address – only record 1 click per hour
  // we only need to do these if skipRatelimit is not true (we skip it in /api/track/:path endpoints)
  if (!skipRatelimit) {
    try {
      // here, we check if the clickId is cached in Redis within the last hour
      const cachedClickId = await recordClickCache.get({
        domain,
        key,
        identityHash,
      });
      if (cachedClickId) {
        return null;
      }
    } catch (error) {
      console.error(`[recordClickCache error]: ${error}`);
      // if redis fails, return null so we don't overwhelm TB/MySQL
      return null;
    }
  }

  const isQr = detectQr(req);
  if (isQr) {
    trigger = "qr";
  }

  const onVercel = process.env.VERCEL === "1";
  const selfHosted = !onVercel && tb.name === "postgres";
  // VPS deployments can opt into a country code supplied by their own proxy.
  // Never attribute every self-hosted visitor to the local development fixture.
  const proxyCountry =
    process.env.ANALYTICS_TRUST_COUNTRY_HEADER === "1"
      ? req.headers.get("x-analytics-country")?.toUpperCase()
      : undefined;
  const fallbackGeo = selfHosted
    ? {
        continent: "",
        country:
          proxyCountry && /^[A-Z]{2}$/.test(proxyCountry)
            ? proxyCountry
            : "Unknown",
        region: "",
        city: "",
        latitude: "",
        longitude: "",
      }
    : LOCALHOST_GEO_DATA;
  // Vercel's geolocation().region is the edge location, not the subdivision.
  const continent = onVercel
    ? req.headers.get("x-vercel-ip-continent")
    : fallbackGeo.continent;
  const region = onVercel
    ? req.headers.get("x-vercel-ip-country-region")
    : fallbackGeo.region;
  const geo = onVercel ? geolocation(req) : fallbackGeo;
  const ip = onVercel ? ipAddress(req) : selfHosted ? "" : LOCALHOST_IP;
  const isEuCountry = geo.country && EU_COUNTRY_CODES.includes(geo.country);

  const referer = referrer || req.headers.get("referer");

  const clickData = {
    timestamp: timestamp || new Date(Date.now()).toISOString(),
    identity_hash: identityHash,
    click_id: clickId,
    workspace_id: workspaceId || "",
    link_id: linkId,
    domain,
    key,
    url: url || "",
    ip:
      // only record IP if it's a valid IP and not from a EU country
      typeof ip === "string" && ip.trim().length > 0 && !isEuCountry ? ip : "",
    continent: continent || "",
    country: geo.country || "Unknown",
    region: region || "Unknown",
    city: geo.city || "Unknown",
    latitude: geo.latitude || "Unknown",
    longitude: geo.longitude || "Unknown",
    vercel_region: geo.region || "",
    device: capitalize(ua.device.type) || "Desktop",
    device_vendor: ua.device.vendor || "Unknown",
    device_model: ua.device.model || "Unknown",
    browser: ua.browser.name || "Unknown",
    browser_version: ua.browser.version || "Unknown",
    engine: ua.engine.name || "Unknown",
    engine_version: ua.engine.version || "Unknown",
    os: ua.os.name || "Unknown",
    os_version: ua.os.version || "Unknown",
    cpu_architecture: ua.cpu?.architecture || "Unknown",
    ua: ua.ua || "Unknown",
    bot: ua.isBot,
    qr: isQr,
    referer: referer ? getDomainWithoutWWW(referer) || "(direct)" : "(direct)",
    referer_url: referer || "(direct)",
    trigger,
  };

  if (shouldCacheClickId) {
    // cache the click ID and its corresponding click data in Redis for 5 minutes
    // providers may not have committed the click when the first conversion arrives
    await redis.set(`clickIdCache:${clickId}`, clickData, { ex: 60 * 5 });
  }

  waitUntil(
    (async () => {
      const response = await Promise.allSettled([
        ingestClick(clickData),

        // cache the recorded click for the corresponding IP address in Redis for 1 hour
        recordClickCache.set({
          domain,
          key,
          identityHash,
          clickId,
        }),

        publishLinkClickEvent({
          linkId,
          timestamp: clickData.timestamp,
          ...(workspaceId && url && { workspaceId }),
        }),

        // Publish the click event
        publishWorkspaceClickEvent(clickData),
      ]);

      // Find the rejected promises and log them
      if (response.some((result) => result.status === "rejected")) {
        const errors = response
          .map((result, index) => {
            if (result.status === "rejected") {
              const operations = [
                "Analytics click ingestion",
                "recordClickCache set",
                "Click stats stream publish",
                "Workspace click event publish",
              ];
              return {
                operation: operations[index] || `Operation ${index}`,
                error: result.reason,
                errorString: JSON.stringify(result.reason, null, 2),
              };
            }
            return null;
          })
          .filter((err): err is NonNullable<typeof err> => err !== null);

        console.error("[Record click] - Rejected promises:", {
          totalErrors: errors.length,
          errors: errors.map((err) => ({
            operation: err.operation,
            error: err.error,
            errorString: err.errorString,
          })),
        });
      }
    })(),
  );

  return clickData;
}
