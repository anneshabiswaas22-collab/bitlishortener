import { buildBusinessDestination } from "@/lib/links/business-templates";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import { describe, expect, it } from "vitest";

const upi = {
  kind: "upi",
  vpa: "store.123@okaxis",
  payee: "A+B & Sons 50% off",
};

describe("business link templates", () => {
  it.each(["+91 (98765) 43210", "0091-98765-43210"])(
    "normalizes %s and preserves the message as one query value",
    (phone) => {
      const message = "Hello! Tea + cake? & кофе ☕";
      const target = new URL(
        buildBusinessDestination({ kind: "whatsapp", phone, message }),
      );
      expect(target.origin + target.pathname).toBe(
        "https://wa.me/919876543210",
      );
      expect(target.searchParams.get("text")).toBe(message);
      expect(Object.fromEntries(target.searchParams)).toMatchObject({
        utm_source: "bitlishortener",
        utm_medium: "shortlink",
        utm_campaign: "whatsapp",
      });
    },
  );

  it.each([
    "9876543210",
    "+01",
    "+1234567890123456",
    "+91ABC123456",
    "+91\n9876543210",
  ])("rejects invalid international number %j", (phone) => {
    expect(() =>
      buildBusinessDestination({ kind: "whatsapp", phone }),
    ).toThrow();
  });

  it("builds a fixed-amount INR payment and encodes the payee once", () => {
    const target = new URL(
      buildBusinessDestination({ ...upi, amount: "120.50" }),
    );
    expect(target.protocol + "//" + target.host).toBe("upi://pay");
    expect(Object.fromEntries(target.searchParams)).toMatchObject({
      pa: upi.vpa,
      pn: upi.payee,
      cu: "INR",
      am: "120.50",
      utm_campaign: "upi",
    });
  });

  it("omits the amount for an open payment request", () => {
    expect(new URL(buildBusinessDestination(upi)).searchParams.has("am")).toBe(
      false,
    );
  });

  it.each(["-1", "0.00", "1.234", "1e4", "NaN"])(
    "rejects invalid amount %s",
    (amount) => {
      expect(() => buildBusinessDestination({ ...upi, amount })).toThrow();
    },
  );

  it.each(["store", "store@@bank", "store@bank&am=1", "x y@bank"])(
    "rejects invalid UPI ID %s",
    (vpa) => {
      expect(() => buildBusinessDestination({ ...upi, vpa })).toThrow();
    },
  );

  it.each([
    "ChIJ-test_123",
    "https://search.google.com/local/writereview?placeid=ChIJ-test_123&ref=other",
  ])("builds a write-review URL from %s", (place) => {
    const target = new URL(
      buildBusinessDestination({ kind: "google-review", place }),
    );
    expect(target.origin + target.pathname).toBe(
      "https://search.google.com/local/writereview",
    );
    expect(target.searchParams.get("placeid")).toBe("ChIJ-test_123");
    expect(target.searchParams.get("utm_campaign")).toBe("google-review");
    expect(target.searchParams.has("ref")).toBe(false);
  });

  it("accepts the Business Profile share-for-review link", () => {
    const target = new URL(
      buildBusinessDestination({
        kind: "google-review",
        place: "https://g.page/r/store_123/review",
      }),
    );
    expect(target.origin + target.pathname).toBe(
      "https://g.page/r/store_123/review",
    );
  });

  it.each([
    "",
    "https://example.com/r/store/review",
    "https://g.page/maps",
    "https://search.google.com/local/writereview?placeid=bad%26id",
  ])("rejects an invalid review destination %j", (place) => {
    expect(() =>
      buildBusinessDestination({ kind: "google-review", place }),
    ).toThrow();
  });

  it.each([
    "pro",
    "business",
    "business plus",
    "business extra",
    "business max",
    "agency",
    "advanced",
    "enterprise",
  ])("enables templates for %s", (plan) => {
    expect(getPlanCapabilities(plan).canUseBusinessLinkTemplates).toBe(true);
  });

  it.each(["free", undefined, "unknown"])(
    "disables templates for %s",
    (plan) => {
      expect(getPlanCapabilities(plan).canUseBusinessLinkTemplates).toBe(false);
    },
  );
});
