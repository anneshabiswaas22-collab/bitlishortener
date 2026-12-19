import {
  decodeKeyIfCaseSensitive,
  encodeKey,
  isCaseSensitiveDomain,
} from "@/lib/api/links/case-sensitivity";
import { prisma } from "@/lib/prisma";
import {
  LEGAL_WORKSPACE_ID,
  punyEncode,
  safeDecodeURIComponent,
} from "@dub/utils";
import type { Link, Project } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { gateProblem } from "./accounts";
import { cookieName, gateFingerprint, verifyGrant } from "./tokens";

const include = {
  webhooks: { select: { webhookId: true } },
  project: {
    select: {
      id: true,
      plan: true,
      disabledAt: true,
      webhookEnabled: true,
      name: true,
    },
  },
} as const;
export type GatedLink = Link & {
  project: Pick<
    Project,
    "id" | "plan" | "disabledAt" | "webhookEnabled" | "name"
  > | null;
};

// An old public redirect may still be cached on other instances. Check
// the indexed domain/key before using it, with the same encoding as getLinkViaEdge.
export function gateForKey(domain: string, key: string) {
  return prisma.link.findUnique({
    where: {
      domain_key: {
        domain,
        key: isCaseSensitiveDomain(domain)
          ? encodeKey(key)
          : punyEncode(safeDecodeURIComponent(key)),
      },
      gateMode: { not: null },
    },
    include,
  });
}

export function gateIsActive(link: GatedLink) {
  return (
    !!link.gateMode &&
    !!link.project &&
    link.projectId !== LEGAL_WORKSPACE_ID &&
    !link.project.disabledAt &&
    !link.disabledAt &&
    (!link.expiresAt || link.expiresAt.getTime() > Date.now()) &&
    !gateProblem(link, link.project)
  );
}

export async function activeGate(id: string, headers: Pick<Headers, "get">) {
  const domain = headers
    .get("host")
    ?.toLowerCase()
    .replace(/^www\./, "");
  if (!domain) return null;
  const link = await prisma.link.findUnique({
    where: { id, domain, gateMode: { not: null } },
    include,
  });
  if (
    !link ||
    !gateIsActive(link) ||
    !link.project ||
    !link.projectId ||
    !link.gateMode
  )
    return null;
  return {
    ...link,
    project: link.project,
    projectId: link.projectId,
    gateMode: link.gateMode,
  };
}

export function shortUrl(link: Pick<Link, "domain" | "key">) {
  const protocol = /^(?:[\w.-]+\.)?localhost(?::\d+)?$/.test(link.domain)
    ? "http"
    : "https";
  const url = new URL(`${protocol}://${link.domain}`);
  const key = decodeKeyIfCaseSensitive(link);
  url.pathname = key === "_root" ? "/" : `/${key}`;
  return url;
}

export const gateHeaders = {
  "Cache-Control": "private, no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
};

export function gateChallenge(req: NextRequest, link: GatedLink) {
  if (!gateIsActive(link))
    return new NextResponse("This link is unavailable.", {
      status: 410,
      headers: gateHeaders,
    });
  if (
    req.headers.get("host")?.toLowerCase() === `www.${link.domain}` &&
    req.method === "GET"
  ) {
    const target = shortUrl(link);
    target.search = req.nextUrl.search;
    return NextResponse.redirect(target, { status: 302, headers: gateHeaders });
  }
  const query = req.nextUrl.searchParams;
  const callback =
    query.has("__gate_checkout") || query.has("razorpay_payment_link_id");
  const submit = req.method === "POST" || callback;
  if (
    !submit &&
    req.method === "GET" &&
    verifyGrant(
      req.cookies.get(cookieName(link.id, "access"))?.value,
      gateFingerprint(link),
    )
  )
    return null;
  const url = req.nextUrl.clone();
  url.pathname = `/password/${link.id}/${submit ? "redeem" : "access"}`;
  return NextResponse.rewrite(url, { headers: gateHeaders });
}
