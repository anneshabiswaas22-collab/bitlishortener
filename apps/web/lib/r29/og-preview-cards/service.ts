import { createHash } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export const OG_META_TEXT_MAX_LENGTH = 160;

export interface BuildOgPreviewManifestInput {
  cardKey: string;
  title: string;
  description: string;
  ogVersion: number;
  cdnBaseUrl: string;
}

export interface OgPreviewMetaTags {
  "og:title": string;
  "og:description": string;
  "og:image": string;
  "og:type": "website";
  "twitter:card": "summary_large_image";
  "twitter:title": string;
  "twitter:description": string;
  "twitter:image": string;
}

export interface OgPreviewManifest {
  cdnUrl: string;
  ogVersion: number;
  digestSha256: string;
  metaTags: OgPreviewMetaTags;
}

export class InvalidCdnUrlError extends Error {
  constructor(message = "cdnBaseUrl must be a valid https:// URL.") {
    super(message);
    this.name = "InvalidCdnUrlError";
  }
}

export function isValidHttpsCdnUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || !trimmed.toLowerCase().startsWith("https://")) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function sanitizeOgMetaText(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, OG_META_TEXT_MAX_LENGTH);
}

export function buildOgPreviewManifest(
  input: BuildOgPreviewManifestInput,
): OgPreviewManifest {
  const trimmedBaseUrl = input.cdnBaseUrl.trim();
  if (!isValidHttpsCdnUrl(trimmedBaseUrl)) {
    throw new InvalidCdnUrlError(
      `Invalid CDN base URL "${input.cdnBaseUrl}": must use https:// with a valid hostname.`,
    );
  }

  const parsedUrl = new URL(trimmedBaseUrl);
  parsedUrl.searchParams.set("v", String(input.ogVersion));
  const cdnUrl = parsedUrl.toString();

  const sanitizedTitle = sanitizeOgMetaText(input.title);
  const sanitizedDescription = sanitizeOgMetaText(input.description);

  const metaTags: OgPreviewMetaTags = {
    "og:title": sanitizedTitle,
    "og:description": sanitizedDescription,
    "og:image": cdnUrl,
    "og:type": "website",
    "twitter:card": "summary_large_image",
    "twitter:title": sanitizedTitle,
    "twitter:description": sanitizedDescription,
    "twitter:image": cdnUrl,
  };

  const canonicalPayload = canonicalJson({
    cardKey: input.cardKey,
    title: sanitizedTitle,
    description: sanitizedDescription,
    ogVersion: input.ogVersion,
    cdnUrl,
    metaTags,
  });

  const digestSha256 = createHash("sha256")
    .update(canonicalPayload, "utf8")
    .digest("hex");

  return {
    cdnUrl,
    ogVersion: input.ogVersion,
    digestSha256,
    metaTags,
  };
}
