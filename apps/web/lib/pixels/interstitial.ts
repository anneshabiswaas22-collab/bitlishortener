import { DUB_HEADERS } from "@dub/utils";
import { NextRequest, NextResponse } from "next/server";
import type { PixelTag } from "./config";
import { getActivePixels } from "./delivery";

function escapeAttribute(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Build only the vendor queues needed on this link. IDs come from validated workspace records.
function providerScripts(tags: PixelTag[]) {
  const ids = (provider: PixelTag["provider"]) =>
    tags.filter((p) => p.provider === provider).map((p) => p.externalId);
  const scripts = [
    'function load(src){const s=document.createElement("script");s.async=true;s.src=src;document.head.appendChild(s);}',
  ];
  if (ids("META").length)
    scripts.push(`
    window.fbq=function(){if(fbq.callMethod)fbq.callMethod.apply(fbq,arguments);else fbq.queue.push(arguments);};
    fbq.queue=[];fbq.loaded=true;fbq.version="2.0";fbq.push=fbq;window._fbq=fbq;
    ${JSON.stringify(ids("META"))}.forEach(id=>fbq("init",id));fbq("track","PageView");
    load("https://connect.facebook.net/en_US/fbevents.js");`);
  if (ids("GOOGLE_ADS").length)
    scripts.push(`
    window.dataLayer=[];window.gtag=function(){dataLayer.push(arguments);};gtag("js",new Date());
    const googleIds=${JSON.stringify(ids("GOOGLE_ADS"))};googleIds.forEach(id=>gtag("config",id));
    load("https://www.googletagmanager.com/gtag/js?id="+googleIds[0]);`);
  if (ids("LINKEDIN").length)
    scripts.push(`
    window._linkedin_data_partner_ids=${JSON.stringify(ids("LINKEDIN"))};
    window._linkedin_partner_id=_linkedin_data_partner_ids[0];
    window.lintrk=function(a,b){lintrk.q.push([a,b]);};lintrk.q=[];
    load("https://snap.licdn.com/li.lms-analytics/insight.min.js");`);
  if (ids("TIKTOK").length)
    scripts.push(`
    window.TiktokAnalyticsObject="ttq";const ttq=window.ttq=[];ttq._i={};ttq._t={};ttq._o={};
    ttq.methods="page track identify instances debug on off once ready alias group enableCookie disableCookie holdConsent revokeConsent grantConsent".split(" ");
    ttq.setAndDefer=(queue,name)=>{queue[name]=(...args)=>queue.push([name,...args]);};
    ttq.methods.forEach(name=>ttq.setAndDefer(ttq,name));
    ttq.instance=id=>{const queue=ttq._i[id]||[];ttq.methods.forEach(name=>ttq.setAndDefer(queue,name));return queue;};
    ${JSON.stringify(ids("TIKTOK"))}.forEach(id=>{const src="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i[id]=[];ttq._i[id]._u=src;ttq._t[id]=Date.now();ttq._o[id]={};
      load(src+"?sdkid="+id+"&lib=ttq");});ttq.page();`);
  return scripts.join("\n");
}

function interstitial(destination: string, tags: PixelTag[], delayMs: number) {
  const url = escapeAttribute(destination);
  const nonce = crypto.randomUUID().replace(/-/g, "");
  // The timer and both HTML fallbacks are independent of provider loading and callbacks.
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Continuing to your link</title><meta http-equiv="refresh" content="${Math.ceil(delayMs / 1000) + 1};url=${url}"><noscript><meta http-equiv="refresh" content="0;url=${url}"></noscript></head><body><a id="continue" href="${url}" rel="noreferrer">Continue to destination</a><script nonce="${nonce}">setTimeout(()=>location.replace(document.getElementById("continue").href),${delayMs});
    // Give providers the short-link path without visitor query parameters.
    if(location.search || location.hash)history.replaceState(null,"",location.pathname);
    (function(){${providerScripts(tags)}})();</script></body></html>`;
  return new NextResponse(html, {
    headers: {
      ...DUB_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'nonce-${nonce}' https://connect.facebook.net https://www.googletagmanager.com https://www.googleadservices.com https://googleads.g.doubleclick.net https://snap.licdn.com https://analytics.tiktok.com; img-src https: data:; connect-src https:; frame-src https://*.doubleclick.net https://*.googletagmanager.com https://*.google.com`,
    },
  });
}

export async function pixelRedirect(
  req: NextRequest,
  destination: string,
  status: 301 | 302,
  headers: Record<string, string>,
  link: { id: string; projectId?: string | null; hasPixels?: boolean },
  isBot: boolean,
) {
  if (!link.hasPixels)
    return NextResponse.redirect(destination, { status, headers });
  const redirect = () =>
    NextResponse.redirect(destination, {
      status: 302,
      headers: { ...headers, "Cache-Control": "private, no-store" },
    });
  if (
    !link.projectId ||
    isBot ||
    req.method !== "GET" ||
    req.headers.get("dnt") === "1" ||
    req.headers.get("sec-gpc") === "1" ||
    req.nextUrl.searchParams.has("dub-no-track") ||
    !/^https?:\/\//i.test(destination)
  )
    return redirect();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Fail open if the optional pixel lookup is slow or unavailable.
    const active = await Promise.race([
      getActivePixels(link.id, link.projectId),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 350);
      }),
    ]);
    return active
      ? interstitial(destination, active.tags, active.delayMs)
      : redirect();
  } catch {
    return redirect();
  } finally {
    clearTimeout(timer);
  }
}
