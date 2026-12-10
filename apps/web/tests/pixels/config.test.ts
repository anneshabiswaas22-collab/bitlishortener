import {
  DEFAULT_PIXEL_DELAY,
  pixelSchema,
  selectionSchema,
} from "@/lib/pixels/config";
import { getPixelLimit } from "@/lib/plan-capabilities";
import { expect, it } from "vitest";

it.each([
  ["META", "1234567890"],
  ["GOOGLE_ADS", "AW-123456789"],
  ["LINKEDIN", "12345"],
  ["TIKTOK", "C123456789ABCDEFGHIJ"],
])("validates a %s account ID", (provider, externalId) => {
  expect(
    pixelSchema.parse({
      provider,
      externalId: externalId.toLowerCase(),
      name: "  launch  ",
    }),
  ).toEqual({ provider, externalId, name: "launch" });
});
it.each([
  ["META", "abcde"],
  ["META", '12345"'],
  ["GOOGLE_ADS", "G-123456"],
  ["GOOGLE_ADS", "AW-123456/label"],
  ["TIKTOK", "https://example.org"],
  ["LINKEDIN", "123<a>"],
  ["OTHER", "123456"],
])("rejects malformed %s IDs", (provider, externalId) => {
  expect(
    pixelSchema.safeParse({ provider, externalId, name: "Pixel" }).success,
  ).toBe(false);
});
it.each([
  [undefined, 0],
  ["free", 0],
  ["other", 0],
  ["constructor", 0],
  ["pro", 3],
  ["business", 15],
  ["business plus", 15],
  ["agency", 50],
  ["enterprise", 50],
] as const)("limits %s to %s pixels", (plan, count) =>
  expect(getPixelLimit(plan)).toBe(count),
);
it("allows clearing, defaults the delay, and rejects duplicate IDs and invalid timing", () => {
  expect(selectionSchema.parse({ pixelIds: [] })).toEqual({
    pixelIds: [],
    delayMs: DEFAULT_PIXEL_DELAY,
  });
  for (const input of [
    { pixelIds: ["a", "a"] },
    { pixelIds: [], delayMs: -1 },
    { pixelIds: [], delayMs: 3001 },
    { pixelIds: [], delayMs: 1.5 },
  ])
    expect(selectionSchema.safeParse(input).success).toBe(false);
});
