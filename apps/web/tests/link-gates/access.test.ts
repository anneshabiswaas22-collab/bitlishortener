import { gateAvailability, gateProblem } from "@/lib/link-gates/accounts";
import { displayPrice, parseAmount } from "@/lib/link-gates/config";
import {
  ACCESS_TTL,
  gateFingerprint,
  issueGrant,
  verifyGrant,
} from "@/lib/link-gates/tokens";
import { samplePayload } from "@/lib/webhook/sample-events/payload";
import { webhookEventSchema } from "@/lib/webhook/schemas";
import { createLinkBodySchema } from "@/lib/zod/schemas/links";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const workspace = { id: "creator", plan: "pro" };
const email = {
  url: "https://example.org/download",
  gateMode: "EMAIL_GATE",
} as const;
const paid = {
  ...email,
  gateMode: "PAYWALL_GATE",
  gateAmount: 1099,
  gateCurrency: "USD",
  gateProvider: "stripe",
} as const;

beforeEach(() => {
  vi.stubEnv("LINK_GATE_SECRET", "s".repeat(32));
  vi.stubEnv(
    "LINK_GATE_ACCOUNTS",
    JSON.stringify({
      ws_creator: {
        stripeSecretKey: "example",
        razorpay: { keyId: "id", keySecret: "secret" },
      },
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("link gate settings", () => {
  it.each([
    "pro",
    "business",
    "agency",
    "business plus",
    "advanced",
    "enterprise",
  ])("allows both modes on %s", (plan) => {
    for (const config of [email, paid]) {
      expect(createLinkBodySchema.parse(config)).toMatchObject(config);
      expect(gateProblem(config, { ...workspace, plan })).toBeUndefined();
    }
  });
  it("leaves ordinary links alone and rejects anonymous, free and unknown plans", () => {
    expect(gateProblem({ url: email.url })).toBeUndefined();
    expect(gateProblem(email)?.code).toBe("forbidden");
    for (const plan of ["free", "unknown"])
      expect(gateProblem(paid, { ...workspace, plan })?.code).toBe("forbidden");
  });
  it("requires a signing key and the workspace's own provider account", () => {
    expect(gateProblem(paid, { ...workspace, id: "other" })?.error).toMatch(
      /not configured/,
    );
    vi.stubEnv("LINK_GATE_ACCOUNTS", "malformed");
    expect(gateAvailability("creator")).toEqual({
      stripe: false,
      razorpay: false,
      signing: true,
    });
    expect(gateProblem(email, workspace)).toBeUndefined();
    vi.stubEnv("LINK_GATE_SECRET", "short");
    expect(gateProblem(email, workspace)?.error).toMatch(/SECRET/);
    expect(() => issueGrant("abc")).toThrow();
  });
  it("rejects incompatible or underpriced combinations", () => {
    for (const input of [
      { ...email, password: "test" },
      { ...email, publicStats: true },
      { ...email, gateAmount: 100 },
      { ...email, url: "mailto:test@example.org" },
      { ...paid, gateProvider: "razorpay" as const },
      { ...paid, gateAmount: 99 },
      { ...paid, gateAmount: 101.2 },
      { ...paid, gateCurrency: null },
    ]) {
      expect(gateProblem(input, workspace)?.code).toBe("unprocessable_entity");
    }
    expect(
      gateProblem(
        { ...paid, gateProvider: "razorpay", gateCurrency: "INR" },
        workspace,
      ),
    ).toBeUndefined();
    for (const fields of [
      { gateMode: "paid" },
      { gateCurrency: "EUR" },
      { gateProvider: "fake" },
      { gateAmount: 15.01 },
      { gateAmount: -1 },
    ]) {
      expect(
        createLinkBodySchema.safeParse({ ...paid, ...fields }).success,
      ).toBe(false);
    }
  });
  it("parses cents or paise exactly", () => {
    expect(parseAmount(" 19.9 ")).toBe(1990);
    expect(parseAmount("2.05")).toBe(205);
    expect(displayPrice(1099, "USD")).toBe("$10.99");
    for (const input of ["1000000", "2.005", "2e1", "-1", "3,0", ""])
      expect(parseAmount(input)).toBeNull();
  });
  it("registers a valid workspace webhook sample", () => {
    const event = {
      id: "evt_sample",
      event: "link.unlocked",
      createdAt: new Date().toISOString(),
      data: samplePayload["link.unlocked"],
    };
    expect(webhookEventSchema.parse(event)).toEqual(event);
  });
});

describe("signed access", () => {
  const link = {
    ...paid,
    id: "abc",
    projectId: "team",
    domain: "go.example.org",
    key: "book",
    ios: null,
    android: null,
    geo: null,
    testVariants: null,
  };
  const fingerprint = gateFingerprint(link);
  it("binds grants to the link, destination, workspace, price and scope", () => {
    const grant = issueGrant(fingerprint);
    expect(verifyGrant(grant, fingerprint)).toBe(true);
    expect(verifyGrant(grant, fingerprint, "order")).toBe(false);
    expect(verifyGrant(issueGrant(fingerprint, "order"), fingerprint)).toBe(
      false,
    );
    expect(
      verifyGrant(issueGrant(fingerprint, "order"), fingerprint, "other"),
    ).toBe(false);
    for (const change of [
      { url: "https://other.test" },
      { id: "b" },
      { projectId: "b" },
      { gateAmount: 1111 },
      { domain: "other.test" },
      { ios: "https://example.org/ios" },
    ]) {
      expect(verifyGrant(grant, gateFingerprint({ ...link, ...change }))).toBe(
        false,
      );
    }
    vi.stubEnv("LINK_GATE_SECRET", "b".repeat(32));
    expect(verifyGrant(grant, fingerprint)).toBe(false);
  });
  it("rejects tampered, missing and expired signatures", () => {
    vi.useFakeTimers();
    const grant = issueGrant(fingerprint);
    for (const value of [
      undefined,
      grant + ".",
      grant.slice(1),
      "unlocked",
      grant.replace(/^\d+/, "9999999999"),
    ])
      expect(verifyGrant(value, fingerprint)).toBe(false);
    vi.advanceTimersByTime(ACCESS_TTL * 1000);
    expect(verifyGrant(grant, fingerprint)).toBe(false);
  });
});
