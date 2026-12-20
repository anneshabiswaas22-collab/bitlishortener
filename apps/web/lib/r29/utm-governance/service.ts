export interface NormalizeAndValidateUtmParams {
  rawSource: string;
  rawMedium?: string;
  rawCampaign?: string;
  allowedSources: readonly string[];
  lowercaseForce: boolean;
}

export interface UtmValidationResult {
  cleanSource: string;
  cleanMedium: string;
  cleanCampaign: string;
  valid: boolean;
  normalizedChanges: string[];
  reason?: string;
}

export interface ComputeUtmCleanRateParams {
  totalLinks: number;
  compliantLinks: number;
}

function normalizeToken(
  field: string,
  raw: string | undefined,
  lowercaseForce: boolean,
  changes: string[],
): string {
  if (raw === undefined) {
    return "";
  }

  let current = raw;
  const trimmed = current.trim();
  if (trimmed !== current) {
    changes.push(`${field}:trimmed`);
    current = trimmed;
  }

  const underscored = current.replace(/\s+/g, "_");
  if (underscored !== current) {
    changes.push(`${field}:spaces_to_underscores`);
    current = underscored;
  }

  if (lowercaseForce) {
    const lower = current.toLowerCase();
    if (lower !== current) {
      changes.push(`${field}:lowercased`);
      current = lower;
    }
  }

  return current;
}

export function normalizeAndValidateUtm(
  params: NormalizeAndValidateUtmParams,
): UtmValidationResult {
  const normalizedChanges: string[] = [];

  const cleanSource = normalizeToken(
    "utm_source",
    params.rawSource,
    params.lowercaseForce,
    normalizedChanges,
  );
  const cleanMedium = normalizeToken(
    "utm_medium",
    params.rawMedium,
    params.lowercaseForce,
    normalizedChanges,
  );
  const cleanCampaign = normalizeToken(
    "utm_campaign",
    params.rawCampaign,
    params.lowercaseForce,
    normalizedChanges,
  );

  if (!cleanSource) {
    return {
      cleanSource,
      cleanMedium,
      cleanCampaign,
      valid: false,
      normalizedChanges,
      reason: "utm_source must not be empty.",
    };
  }

  const normalizedAllowed = new Set(
    params.allowedSources
      .map((entry) => {
        const trimmed = entry.trim().replace(/\s+/g, "_");
        return params.lowercaseForce ? trimmed.toLowerCase() : trimmed;
      })
      .filter((entry) => entry.length > 0),
  );

  if (normalizedAllowed.size === 0 || !normalizedAllowed.has(cleanSource)) {
    return {
      cleanSource,
      cleanMedium,
      cleanCampaign,
      valid: false,
      normalizedChanges,
      reason: `Disallowed utm_source "${cleanSource}".`,
    };
  }

  return {
    cleanSource,
    cleanMedium,
    cleanCampaign,
    valid: true,
    normalizedChanges,
  };
}

export function computeUtmCleanRate(params: ComputeUtmCleanRateParams): number {
  const { totalLinks, compliantLinks } = params;
  if (
    !Number.isFinite(totalLinks) ||
    !Number.isFinite(compliantLinks) ||
    totalLinks <= 0
  ) {
    return 0;
  }

  const clampedCompliant = Math.min(Math.max(compliantLinks, 0), totalLinks);
  const pct = (clampedCompliant / totalLinks) * 100;
  return Math.round(pct * 100) / 100;
}
