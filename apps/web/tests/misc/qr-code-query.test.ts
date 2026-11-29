import { getQRCodeQuerySchema } from "@/lib/zod/schemas/qr";
import { describe, expect, it } from "vitest";

const url = "https://example.com";

describe("QR code query dimensions", () => {
  it("retains defaults and accepts a zero margin", () => {
    expect(getQRCodeQuerySchema.parse({ url })).toMatchObject({
      size: 600,
      margin: 2,
    });
    expect(
      getQRCodeQuerySchema.parse({ url, size: "512", margin: "0" }),
    ).toMatchObject({ size: 512, margin: 0 });
  });

  it("accepts fractional dimensions for SVG rendering", () => {
    expect(
      getQRCodeQuerySchema.parse({ url, size: "512.5", margin: "2.5" }),
    ).toMatchObject({ size: 512.5, margin: 2.5 });
  });

  it.each(["0", "-1"])("rejects a size of %s", (size) => {
    expect(getQRCodeQuerySchema.safeParse({ url, size }).success).toBe(false);
  });

  it("rejects a negative margin", () => {
    expect(getQRCodeQuerySchema.safeParse({ url, margin: "-1" }).success).toBe(
      false,
    );
  });
});
