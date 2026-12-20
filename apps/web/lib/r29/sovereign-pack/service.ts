import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const REQUIRED_SOVEREIGN_COMPONENTS = [
  "nextjs",
  "postgres",
  "redis",
  "clickhouse",
] as const;

export type RequiredSovereignComponent =
  (typeof REQUIRED_SOVEREIGN_COMPONENTS)[number];

export interface SovereignPackManifest {
  releaseKey: string;
  helmChartVersion: string;
  complianceProfile: string;
  components: string[];
  helmInstallCommand: string;
  manifestSha256: string;
  attestationSig: string;
}

export class MissingSovereignComponentsError extends Error {
  readonly missingComponents: string[];

  constructor(missingComponents: string[]) {
    super(
      `Missing required self-hosted components: ${missingComponents.join(", ")}.`,
    );
    this.name = "MissingSovereignComponentsError";
    this.missingComponents = missingComponents;
  }
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

function sanitizeHelmToken(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, "");
}

function signManifestSha256(
  manifestSha256: string,
  signingSecret: string,
): string {
  return createHmac("sha256", signingSecret)
    .update(`r29-f73:${manifestSha256}`, "utf8")
    .digest("hex");
}

export function buildSovereignHelmPackManifest(params: {
  releaseKey: string;
  helmChartVersion: string;
  complianceProfile: string;
  components: readonly string[];
  signingSecret: string;
}): SovereignPackManifest {
  const signingSecret = params.signingSecret?.trim();
  if (!signingSecret) {
    throw new Error("A non-empty signingSecret is required.");
  }

  const normalizedComponents = [
    ...new Set(
      params.components
        .map((c) => c.trim().toLowerCase())
        .filter((c) => c.length > 0),
    ),
  ].sort();

  const componentSet = new Set(normalizedComponents);
  const missing = REQUIRED_SOVEREIGN_COMPONENTS.filter(
    (req) => !componentSet.has(req),
  );
  if (missing.length > 0) {
    throw new MissingSovereignComponentsError([...missing]);
  }

  const releaseKey = sanitizeHelmToken(params.releaseKey);
  const helmChartVersion = sanitizeHelmToken(params.helmChartVersion);
  const complianceProfile = sanitizeHelmToken(params.complianceProfile);

  const helmInstallCommand = [
    `helm upgrade --install ${releaseKey}`,
    `oci://registry.bitlishortener.internal/charts/sovereign-pack`,
    `--version ${helmChartVersion}`,
    `--namespace bitlishortener-sovereign --create-namespace`,
    `--set complianceProfile=${complianceProfile}`,
    `--set components=${normalizedComponents.join(",")}`,
  ].join(" ");

  const canonicalPayload = canonicalJsonStringify({
    releaseKey,
    helmChartVersion,
    complianceProfile,
    components: normalizedComponents,
    helmInstallCommand,
  });

  const manifestSha256 = createHash("sha256")
    .update(canonicalPayload, "utf8")
    .digest("hex");

  const attestationSig = signManifestSha256(manifestSha256, signingSecret);

  return {
    releaseKey,
    helmChartVersion,
    complianceProfile,
    components: normalizedComponents,
    helmInstallCommand,
    manifestSha256,
    attestationSig,
  };
}

export function verifySovereignPackAttestation(params: {
  manifestSha256: string;
  attestationSig: string;
  signingSecret: string;
}): boolean {
  if (
    !params.manifestSha256 ||
    !params.attestationSig ||
    !params.signingSecret
  ) {
    return false;
  }
  const expected = signManifestSha256(
    params.manifestSha256,
    params.signingSecret,
  );
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.attestationSig, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
