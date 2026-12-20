import { createHash } from "node:crypto";

export interface DomainValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export interface CssTokenAuditResult {
  safe: boolean;
  sanitized: Record<string, string>;
  blockedKeys: string[];
}

export interface DualCaSslPlan {
  customDomain: string;
  primaryCa: "letsencrypt";
  fallbackCa: "zerossl";
  cnameTarget: string;
  dkimSelector: string;
  txtVerificationHash: string;
}

const RESERVED_DOMAINS: readonly string[] = [
  "dub.co",
  "bitlishortener.internal",
  "bitlishortener.local",
  "localhost",
  "localdomain",
  "example.internal",
];

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

const HOSTNAME_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_REGEX = /^[a-z]{2,63}$/;

const UNSAFE_CSS_VALUE_PATTERNS: readonly RegExp[] = [
  /javascript\s*:/i,
  /expression\s*\(/i,
  /@import\b/i,
  /url\s*\(\s*['"]?\s*data\s*:/i,
  /<script\b/i,
];

function isReservedOrInternalDomain(hostname: string): boolean {
  for (const reserved of RESERVED_DOMAINS) {
    if (hostname === reserved || hostname.endsWith(`.${reserved}`)) {
      return true;
    }
  }
  return false;
}

function isIpLiteral(hostname: string): boolean {
  if (IPV4_REGEX.test(hostname)) {
    return true;
  }
  if (
    hostname.includes(":") ||
    (hostname.startsWith("[") && hostname.endsWith("]"))
  ) {
    return true;
  }
  return false;
}

export function validateCustomDomain(domain: string): DomainValidationResult {
  if (typeof domain !== "string") {
    return {
      valid: false,
      normalized: "",
      reason: "Custom domain must be a string.",
    };
  }

  const normalized = domain.trim().toLowerCase().replace(/\.+$/, "");

  if (normalized.length === 0) {
    return {
      valid: false,
      normalized,
      reason: "Custom domain must not be empty.",
    };
  }

  if (
    normalized.includes("://") ||
    normalized.includes("/") ||
    normalized.includes("?") ||
    normalized.includes("#") ||
    normalized.includes("@") ||
    /\s/.test(normalized)
  ) {
    return {
      valid: false,
      normalized,
      reason:
        "Custom domain must be a bare hostname without protocol, path, or whitespace.",
    };
  }

  if (normalized === "localhost" || normalized.endsWith(".localhost")) {
    return {
      valid: false,
      normalized,
      reason: "Localhost domains are not permitted.",
    };
  }

  if (isIpLiteral(normalized)) {
    return {
      valid: false,
      normalized,
      reason: "IP addresses are not permitted as custom domains.",
    };
  }

  if (isReservedOrInternalDomain(normalized)) {
    return {
      valid: false,
      normalized,
      reason: `Domain '${normalized}' is reserved and cannot be claimed.`,
    };
  }

  if (normalized.length > 253) {
    return {
      valid: false,
      normalized,
      reason: "Custom domain exceeds maximum length of 253 characters.",
    };
  }

  const labels = normalized.split(".");
  if (labels.length < 2) {
    return {
      valid: false,
      normalized,
      reason: "Custom domain must include at least one dot and a valid TLD.",
    };
  }

  for (const label of labels) {
    if (!HOSTNAME_LABEL_REGEX.test(label)) {
      return {
        valid: false,
        normalized,
        reason: `Invalid DNS label '${label}' in custom domain.`,
      };
    }
  }

  const tld = labels[labels.length - 1];
  if (!TLD_REGEX.test(tld)) {
    return {
      valid: false,
      normalized,
      reason: `Invalid TLD '${tld}' in custom domain.`,
    };
  }

  return { valid: true, normalized };
}

export function sanitizeCustomCssTokens(
  tokens: Record<string, string>,
): CssTokenAuditResult {
  const sanitized: Record<string, string> = {};
  const blockedKeys: string[] = [];

  for (const [rawKey, rawValue] of Object.entries(tokens)) {
    const key = rawKey.trim();
    if (key.length === 0) {
      continue;
    }

    const value =
      typeof rawValue === "string"
        ? rawValue.trim()
        : String(rawValue ?? "").trim();
    const isUnsafe = UNSAFE_CSS_VALUE_PATTERNS.some((pattern) =>
      pattern.test(value),
    );

    if (isUnsafe) {
      blockedKeys.push(key);
      continue;
    }

    sanitized[key] = value;
  }

  return {
    safe: blockedKeys.length === 0,
    sanitized,
    blockedKeys,
  };
}

export function buildDualCaSslPlan(customDomain: string): DualCaSslPlan {
  const normalized = customDomain.trim().toLowerCase().replace(/\.+$/, "");
  const txtVerificationHash = createHash("sha256")
    .update(`r29-f58:domain-verify:${normalized}`, "utf8")
    .digest("hex");

  const dkimSelector = `bl${txtVerificationHash.slice(0, 8)}`;

  return {
    customDomain: normalized,
    primaryCa: "letsencrypt",
    fallbackCa: "zerossl",
    cnameTarget: "edge.cname.bitlishortener.net",
    dkimSelector,
    txtVerificationHash,
  };
}
