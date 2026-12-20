import { timingSafeEqual } from "node:crypto";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";
import { canonicalJson } from "../shared/resilience";

export interface AppleAppSiteAssociation {
  applinks: {
    apps: string[];
    details: Array<{
      appID: string;
      paths: string[];
    }>;
  };
}

export interface AndroidAssetLinkEntry {
  relation: string[];
  target: {
    namespace: "android_app";
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

export function buildAppleAppSiteAssociation(params: {
  iosTeamId: string;
  iosBundleId: string;
  paths?: string[];
}): AppleAppSiteAssociation {
  return {
    applinks: {
      apps: [],
      details: [
        {
          appID: `${params.iosTeamId}.${params.iosBundleId}`,
          paths:
            params.paths && params.paths.length > 0 ? params.paths : ["/*"],
        },
      ],
    },
  };
}

export function buildAndroidAssetLinks(params: {
  androidPackage: string;
  sha256CertFingerprints: string[];
}): AndroidAssetLinkEntry[] {
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: params.androidPackage,
        sha256_cert_fingerprints: params.sha256CertFingerprints,
      },
    },
  ];
}

export interface DeferredInstallTokenPayload {
  tenantId: string;
  appKey: string;
  skadNetworkId: string;
  campaignId: string;
  deepLinkPath: string;
  issuedAtEpochSec: number;
  expiresAtEpochSec: number;
}

export function signDeferredInstallToken(
  payload: DeferredInstallTokenPayload,
  signingSecret: string,
): string {
  const encodedPayload = Buffer.from(canonicalJson(payload), "utf8").toString(
    "base64url",
  );
  const sig = signPayloadHmacSha256(encodedPayload, signingSecret);
  return `${encodedPayload}.${sig}`;
}

export function verifyDeferredInstallToken(params: {
  token: string;
  signingSecret: string;
  expectedTenantId?: string;
  nowEpochSec?: number;
}):
  | { valid: true; payload: DeferredInstallTokenPayload }
  | { valid: false; reason: string } {
  const parts = params.token.split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "malformed_token" };
  }
  const [encodedPayload, providedSig] = parts;
  const expectedSig = signPayloadHmacSha256(
    encodedPayload,
    params.signingSecret,
  );
  const provBuf = Buffer.from(providedSig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (provBuf.length !== expBuf.length || !timingSafeEqual(provBuf, expBuf)) {
    return { valid: false, reason: "invalid_signature" };
  }

  let parsed: DeferredInstallTokenPayload;
  try {
    parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as DeferredInstallTokenPayload;
  } catch {
    return { valid: false, reason: "invalid_payload_json" };
  }

  const now = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (now >= parsed.expiresAtEpochSec) {
    return { valid: false, reason: "token_expired" };
  }
  if (params.expectedTenantId && parsed.tenantId !== params.expectedTenantId) {
    return { valid: false, reason: "tenant_mismatch" };
  }

  return { valid: true, payload: parsed };
}

export function evaluateMobileDeepLinkResolution(params: {
  platform: "ios" | "android" | "web";
  clipboardAccessAllowed: boolean;
  appInstalled: boolean;
  fallbackUrl: string;
}): {
  strategy:
    | "universal_link"
    | "android_app_link"
    | "deferred_skad_token"
    | "web_fallback";
  clipboardFallbackUsed: boolean;
  targetUrl: string;
} {
  if (params.platform === "ios") {
    if (params.appInstalled) {
      return {
        strategy: "universal_link",
        clipboardFallbackUsed: !params.clipboardAccessAllowed,
        targetUrl: params.fallbackUrl,
      };
    }
    return {
      strategy: "deferred_skad_token",
      clipboardFallbackUsed: !params.clipboardAccessAllowed,
      targetUrl: params.fallbackUrl,
    };
  }
  if (params.platform === "android") {
    return {
      strategy: params.appInstalled
        ? "android_app_link"
        : "deferred_skad_token",
      clipboardFallbackUsed: false,
      targetUrl: params.fallbackUrl,
    };
  }
  return {
    strategy: "web_fallback",
    clipboardFallbackUsed: false,
    targetUrl: params.fallbackUrl,
  };
}
