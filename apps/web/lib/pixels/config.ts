import * as z from "zod/v4";

export const providerNames = {
  META: "Meta",
  GOOGLE_ADS: "Google Ads",
  TIKTOK: "TikTok",
  LINKEDIN: "LinkedIn",
} as const;
export type Provider = keyof typeof providerNames;
export type PixelTag = { provider: Provider; externalId: string };
export type WorkspacePixel = PixelTag & { id: string; name: string };
export const DEFAULT_PIXEL_DELAY = 800;
export const MAX_PIXEL_DELAY = 3000;
export const providerPatterns: Record<Provider, RegExp> = {
  META: /^[0-9]{5,20}$/,
  GOOGLE_ADS: /^AW-[0-9]{5,20}$/,
  TIKTOK: /^[A-Z0-9]{20}$/,
  LINKEDIN: /^[0-9]{1,15}$/,
};
export const pixelSchema = z
  .object({
    provider: z.enum(["META", "GOOGLE_ADS", "TIKTOK", "LINKEDIN"]),
    externalId: z.string().trim().max(64).toUpperCase(),
    name: z.string().trim().min(1).max(80),
  })
  .refine((p) => providerPatterns[p.provider].test(p.externalId), {
    message: "Enter a valid pixel ID for the selected provider.",
    path: ["externalId"],
  });
export const selectionSchema = z.object({
  pixelIds: z
    .array(z.string().min(1).max(64))
    .max(50)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Pixel IDs must be unique.",
    ),
  delayMs: z
    .number()
    .int()
    .min(0)
    .max(MAX_PIXEL_DELAY)
    .default(DEFAULT_PIXEL_DELAY),
});
export type PixelSelection = z.infer<typeof selectionSchema>;
export type PixelList = {
  canManage: boolean;
  items: WorkspacePixel[];
  limit: number;
  selection: PixelSelection;
};
