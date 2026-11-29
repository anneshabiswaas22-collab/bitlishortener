import { getFinalUrl } from "@/lib/middleware/utils/get-final-url";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

describe("getFinalUrl for Google Play", () => {
  it("preserves encoded install referrer values and the short link query", () => {
    const destination = new URL(
      "https://play.google.com/store/apps/details?id=com.example.app",
    );
    const originalReferrer = new URLSearchParams({
      utm_source: "brand & partners",
      utm_campaign: "summer+sale",
    });
    destination.searchParams.set("referrer", originalReferrer.toString());

    const req = new NextRequest("https://example.com/app?code=a%2Bb&step=2", {
      headers: { host: "example.com" },
    });
    const result = new URL(getFinalUrl(destination.toString(), { req }));
    const referrer = new URLSearchParams(result.searchParams.get("referrer")!);

    expect(referrer.get("utm_source")).toBe("brand & partners");
    expect(referrer.get("utm_campaign")).toBe("summer+sale");
    expect(referrer.get("deepLink")).toBe(
      "https://example.com/app?code=a%2Bb&step=2",
    );
  });

  it("keeps a literal percent sign from an existing referrer", () => {
    const destination = new URL("https://play.google.com/store/apps/details");
    destination.searchParams.set("referrer", "campaign=25%off");
    const req = new NextRequest("https://example.com/app", {
      headers: { host: "example.com" },
    });
    const result = new URL(getFinalUrl(destination.toString(), { req }));
    const referrer = new URLSearchParams(result.searchParams.get("referrer")!);

    expect(referrer.get("campaign")).toBe("25%off");
    expect(referrer.get("deepLink")).toBe("https://example.com/app");
  });

  it("supports older double-encoded referrers", () => {
    const destination = new URL("https://play.google.com/store/apps/details");
    const originalReferrer = new URLSearchParams({
      utm_source: "brand & partners",
    });
    destination.searchParams.set(
      "referrer",
      encodeURIComponent(originalReferrer.toString()),
    );
    const req = new NextRequest("https://example.com/app", {
      headers: { host: "example.com" },
    });
    const result = new URL(getFinalUrl(destination.toString(), { req }));
    const referrer = new URLSearchParams(result.searchParams.get("referrer")!);

    expect(referrer.get("utm_source")).toBe("brand & partners");
    expect(referrer.get("deepLink")).toBe("https://example.com/app");
  });
});
