import { timingSafeEqual } from "node:crypto";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";
import { canonicalJson } from "../shared/resilience";

export type ThreatVerdict = "allow" | "review" | "takedown";

export interface PhishingScanResult {
  riskScore: number;
  verdict: ThreatVerdict;
  signals: string[];
  impersonatedBrand: string | null;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return dp[m][n];
}

export function scanUrlForPhishingAndBrandAbuse(params: {
  targetUrl: string;
  protectedBrands?: readonly string[];
}): PhishingScanResult {
  const signals: string[] = [];
  let riskScore = 0;
  let impersonatedBrand: string | null = null;
  const raw = params.targetUrl.trim();

  if (/^(javascript|data|vbscript):/i.test(raw)) {
    return {
      riskScore: 100,
      verdict: "takedown",
      signals: ["dangerous_scheme"],
      impersonatedBrand: null,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      riskScore: 90,
      verdict: "takedown",
      signals: ["malformed_url"],
      impersonatedBrand: null,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (host.includes("xn--")) {
    riskScore += 55;
    signals.push("punycode_homograph");
  }
  if (parsed.username || parsed.password || raw.includes("@")) {
    riskScore += 45;
    signals.push("credential_authority_obfuscation");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    riskScore += 40;
    signals.push("raw_ipv4_destination");
  }
  if (/\.(exe|scr|bat|msi|apk)(\?|$)/i.test(parsed.pathname)) {
    riskScore += 50;
    signals.push("executable_malware_payload");
  }

  const sld = host.split(".").slice(-2, -1)[0] ?? host;
  for (const brand of params.protectedBrands ?? []) {
    const cleanBrand = brand.toLowerCase().trim();
    if (!cleanBrand || sld === cleanBrand) continue;
    const dist = levenshtein(sld, cleanBrand);
    if (dist > 0 && dist <= 2) {
      riskScore += 60;
      impersonatedBrand = cleanBrand;
      signals.push(`brand_typosquat:${cleanBrand}`);
      break;
    }
  }

  riskScore = Math.min(100, riskScore);
  const verdict: ThreatVerdict =
    riskScore >= 70 ? "takedown" : riskScore >= 35 ? "review" : "allow";

  return { riskScore, verdict, signals, impersonatedBrand };
}

export function signTakedownAttestation(params: {
  tenantId: string;
  scanKey: string;
  verdict: ThreatVerdict;
  allowlisted: boolean;
  signingSecret: string;
}): string {
  return signPayloadHmacSha256(
    canonicalJson({
      tenantId: params.tenantId,
      scanKey: params.scanKey,
      verdict: params.verdict,
      allowlisted: params.allowlisted,
    }),
    params.signingSecret,
  );
}

export function verifyTakedownAttestation(params: {
  signature: string;
  tenantId: string;
  scanKey: string;
  verdict: ThreatVerdict;
  allowlisted: boolean;
  signingSecret: string;
}): boolean {
  const expected = signTakedownAttestation(params);
  const a = Buffer.from(params.signature, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
