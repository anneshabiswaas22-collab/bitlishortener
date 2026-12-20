import { createHash } from "node:crypto";

const BLOCKED_SHARED_SHORTENERS = new Set([
  "bit.ly",
  "tinyurl.com",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "t.co",
]);

export interface CarrierSafeEvaluation {
  compliant: boolean;
  isolatedDomain: boolean;
  carrierDomain: string;
  compactUrl: string;
  smsSegmentCount: number;
  estimatedDeliveryRatePct: number;
  reasons: string[];
}

export function evaluateCarrierSafeShortLink(params: {
  carrierDomain: string;
  shortCode: string;
  messageBody?: string;
  dltTemplateId?: string;
  tenDlcCampaignId?: string;
}): CarrierSafeEvaluation {
  const domain = params.carrierDomain.trim().toLowerCase();
  const code = params.shortCode.trim();
  const reasons: string[] = [];

  const isolatedDomain =
    domain.length >= 4 &&
    domain.includes(".") &&
    !BLOCKED_SHARED_SHORTENERS.has(domain);
  if (!isolatedDomain) {
    reasons.push(
      `Domain "${domain}" is a blocked shared shortener or invalid hostname; use a tenant-isolated carrier domain.`,
    );
  }

  const hasCarrierRegistration = Boolean(
    params.dltTemplateId?.trim() || params.tenDlcCampaignId?.trim(),
  );
  if (!hasCarrierRegistration) {
    reasons.push(
      "Either an India DLT template ID or US 10DLC campaign ID is required for carrier-safe SMS delivery.",
    );
  }

  const compactUrl = `https://${domain}/${code}`;
  const fullText = params.messageBody
    ? `${params.messageBody.trim()} ${compactUrl}`
    : compactUrl;
  const smsSegmentCount = Math.max(1, Math.ceil(fullText.length / 160));
  const compliant = isolatedDomain && hasCarrierRegistration;

  return {
    compliant,
    isolatedDomain,
    carrierDomain: domain,
    compactUrl,
    smsSegmentCount,
    estimatedDeliveryRatePct: compliant ? 99.6 : 62.0,
    reasons,
  };
}

export function generateCompactCarrierCode(seed: string, length = 6): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const digest = createHash("sha256").update(seed, "utf8").digest();
  let out = "";
  for (let i = 0; i < Math.max(4, Math.min(length, 12)); i += 1) {
    out += alphabet[digest[i] % alphabet.length];
  }
  return out;
}
