import { createHash } from "node:crypto";

export interface BioLinkBlock {
  label: string;
  url: string;
  priority?: number;
}

export interface BioUrlSafetyResult {
  safe: boolean;
  reasons: string[];
}

export interface FlaggedBioUrl {
  url: string;
  reasons: string[];
}

export interface MicrositeSafetyReport {
  safe: boolean;
  flaggedUrls: FlaggedBioUrl[];
}

export interface MicrositeSnapshotInput {
  micrositeSlug: string;
  cnameHost: string;
  themeTokenId: string;
  blocks: readonly BioLinkBlock[];
}

export interface MicrositeSnapshot {
  ssrSnapshotSha256: string;
  sslCnameTarget: string;
  blockCount: number;
  themeTokenId: string;
}

const IPV4_HOST_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const PUNYCODE_RE = /(^|\.)xn--/i;
const RAW_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const RAW_AUTHORITY_AT_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*@/;

function isIpv4Hostname(hostname: string): boolean {
  const match = IPV4_HOST_RE.exec(hostname);
  if (!match) {
    return false;
  }
  return match.slice(1).every((octet) => {
    const value = Number(octet);
    return Number.isInteger(value) && value >= 0 && value <= 255;
  });
}

function normalizeDnsLabel(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
  return cleaned.length > 0 ? cleaned : "microsite";
}

export function scanBioUrlSafety(url: string): BioUrlSafetyResult {
  const reasons: string[] = [];
  const trimmed = url.trim();

  if (trimmed.length === 0) {
    return { safe: false, reasons: ["EMPTY_URL"] };
  }

  const rawSchemeMatch = RAW_SCHEME_RE.exec(trimmed);
  if (rawSchemeMatch) {
    const rawScheme = rawSchemeMatch[1].toLowerCase();
    if (rawScheme !== "http" && rawScheme !== "https") {
      reasons.push(`UNSAFE_SCHEME:${rawScheme}`);
    }
  } else {
    reasons.push("MISSING_HTTP_SCHEME");
  }

  if (RAW_AUTHORITY_AT_RE.test(trimmed)) {
    reasons.push("CREDENTIAL_PHISHING_AT_IN_AUTHORITY");
  }

  if (trimmed.toLowerCase().includes("xn--")) {
    reasons.push("PUNYCODE_HOMOGRAPH_RISK");
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    if (reasons.length === 0) {
      reasons.push("INVALID_URL");
    } else if (!reasons.includes("INVALID_URL")) {
      reasons.push("INVALID_URL");
    }
  }

  if (parsed) {
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      const code = `UNSAFE_SCHEME:${parsed.protocol.replace(/:$/, "")}`;
      if (!reasons.includes(code)) {
        reasons.push(code);
      }
    }

    if (
      (parsed.username.length > 0 || parsed.password.length > 0) &&
      !reasons.includes("CREDENTIAL_PHISHING_AT_IN_AUTHORITY")
    ) {
      reasons.push("CREDENTIAL_PHISHING_AT_IN_AUTHORITY");
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
      PUNYCODE_RE.test(hostname) &&
      !reasons.includes("PUNYCODE_HOMOGRAPH_RISK")
    ) {
      reasons.push("PUNYCODE_HOMOGRAPH_RISK");
    }

    if (isIpv4Hostname(hostname)) {
      reasons.push("RAW_IPV4_HOST_BLOCKED");
    }
  }

  return {
    safe: reasons.length === 0,
    reasons,
  };
}

export function scanMicrositeBlocks(
  blocks: readonly BioLinkBlock[],
): MicrositeSafetyReport {
  const flaggedUrls: FlaggedBioUrl[] = [];

  for (const block of blocks) {
    const result = scanBioUrlSafety(block.url);
    if (!result.safe) {
      flaggedUrls.push({
        url: block.url,
        reasons: result.reasons,
      });
    }
  }

  return {
    safe: flaggedUrls.length === 0,
    flaggedUrls,
  };
}

export function buildMicrositeSnapshot(
  params: MicrositeSnapshotInput,
): MicrositeSnapshot {
  const normalizedSlug = normalizeDnsLabel(params.micrositeSlug);
  const normalizedHost = params.cnameHost.trim().toLowerCase();
  const normalizedTheme = params.themeTokenId.trim();

  const normalizedBlocks = params.blocks
    .map((block, index) => ({
      label: block.label.trim(),
      url: block.url.trim(),
      priority:
        typeof block.priority === "number" && Number.isFinite(block.priority)
          ? Math.trunc(block.priority)
          : index,
    }))
    .sort((a, b) => a.priority - b.priority || a.label.localeCompare(b.label));

  const canonical = JSON.stringify({
    micrositeSlug: normalizedSlug,
    cnameHost: normalizedHost,
    themeTokenId: normalizedTheme,
    blocks: normalizedBlocks,
  });

  const ssrSnapshotSha256 = createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");

  const sslCnameTarget = `${normalizedSlug}.cname.bio-edge.bitlishortener.net`;

  return {
    ssrSnapshotSha256,
    sslCnameTarget,
    blockCount: normalizedBlocks.length,
    themeTokenId: normalizedTheme,
  };
}
