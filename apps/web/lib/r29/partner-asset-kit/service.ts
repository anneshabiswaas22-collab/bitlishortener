import { createHash } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export type PartnerAssetChannel =
  | "linkedin"
  | "x"
  | "youtube"
  | "email"
  | "brand_logo";

export interface PartnerAssetItem {
  id: string;
  channel: PartnerAssetChannel;
  title: string;
  url: string;
}

export interface AssetKitManifest {
  kitKey: string;
  kitVersion: string;
  assetCount: number;
  channels: string[];
  bundleSha256: string;
}

export interface AssetUrlValidationResult {
  valid: boolean;
  invalidUrls: string[];
}

export function validateAssetUrls(
  assets: readonly PartnerAssetItem[],
): AssetUrlValidationResult {
  const invalidUrls: string[] = [];

  for (const asset of assets) {
    const rawUrl = asset.url.trim();
    if (!rawUrl || !rawUrl.toLowerCase().startsWith("https://")) {
      invalidUrls.push(asset.url);
      continue;
    }

    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" || parsed.hostname.length === 0) {
        invalidUrls.push(asset.url);
      }
    } catch {
      invalidUrls.push(asset.url);
    }
  }

  return {
    valid: invalidUrls.length === 0,
    invalidUrls,
  };
}

export function buildVersionedAssetKitManifest(params: {
  kitKey: string;
  kitVersion: string;
  assets: readonly PartnerAssetItem[];
}): AssetKitManifest {
  const channels = Array.from(
    new Set(params.assets.map((asset) => asset.channel)),
  ).sort();

  const normalizedAssets = params.assets.map((asset) => ({
    id: asset.id,
    channel: asset.channel,
    title: asset.title,
    url: asset.url,
  }));

  const canonicalPayload = canonicalJson({
    kitKey: params.kitKey,
    kitVersion: params.kitVersion,
    assets: normalizedAssets,
  });

  const bundleSha256 = createHash("sha256")
    .update(canonicalPayload, "utf8")
    .digest("hex");

  return {
    kitKey: params.kitKey,
    kitVersion: params.kitVersion,
    assetCount: params.assets.length,
    channels,
    bundleSha256,
  };
}
