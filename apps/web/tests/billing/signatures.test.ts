import { availableOffers, offers } from "@/lib/billing/catalog";
import { notification } from "@/lib/billing/notifications";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envelope, secret, sign } from "./fixtures";
vi.mock("server-only", () => ({}));
beforeEach(() => {
  vi.stubEnv("BILLING_STRIPE_WEBHOOK_SECRET", secret);
  vi.stubEnv("PADDLE_WEBHOOK_SECRET", secret);
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", secret);
});
afterEach(() => vi.unstubAllEnvs());
describe.each(["stripe", "razorpay", "paddle"] as const)(
  "%s signatures",
  (provider) => {
    it("accepts a correctly signed notification", () => {
      const { body, headers } = envelope(
        provider,
        "contract",
        "sub_123",
        "evt1",
      );
      expect(notification(provider, body, headers)).toEqual({
        eventId: "evt1",
        reference: "contract",
        externalId: "sub_123",
      });
    });
    it("rejects a changed body even when it parses to the same object", () => {
      const { body, headers } = envelope(
        provider,
        "contract",
        "sub_123",
        "evt1",
      );
      expect(() => notification(provider, body + " ", headers)).toThrow();
    });
    it("rejects missing signatures", () =>
      expect(() => notification(provider, "{}", new Headers())).toThrow());
  },
);
it("rejects stale Paddle signatures", () => {
  const ts = Math.floor(Date.now() / 1000) - 600;
  expect(() =>
    notification(
      "paddle",
      "{}",
      new Headers({
        "paddle-signature": "ts=" + ts + ";h1=" + sign(ts + ":{}"),
      }),
    ),
  ).toThrow();
});
it("rejects an unconfigured or ambiguous catalog and hides unavailable providers", () => {
  vi.stubEnv(
    "BILLING_PRICES",
    JSON.stringify({
      paddle: { pro_monthly: "pri_one", agency_monthly: "pri_one" },
    }),
  );
  expect(() => offers("paddle")).toThrow();
  vi.stubEnv(
    "BILLING_PRICES",
    JSON.stringify({ paddle: { pro_monthly: "pri_one" } }),
  );
  vi.stubEnv("PADDLE_API_KEY", "");
  expect(availableOffers("paddle")).toEqual([]);
});
