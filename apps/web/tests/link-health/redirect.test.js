import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LinkMiddleware } from "../../lib/middleware/link";

const { lookup, click, cache, variant } = vi.hoisted(() => ({
  lookup: vi.fn(),
  click: vi.fn(),
  cache: vi.fn(),
  variant: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("../../lib/api/links/cache", () => ({
  linkCache: { get: cache, _createStaticPagesCacheKeys: () => "" },
}));
vi.mock("../../lib/api/links/record-click-cache", () => ({
  recordClickCache: {},
}));
vi.mock("../../lib/upstash", () => ({}));
vi.mock("../../lib/prisma", () => ({
  prisma: { link: { findUnique: lookup } },
}));
vi.mock("../../lib/tinybird", () => ({ recordClick: click }));
vi.mock("../../lib/planetscale", () => ({
  getLinkViaEdge: async () => ({ password: "pass" }),
}));
vi.mock("../../lib/middleware/utils/cache-deeplink-click-data", () => ({}));
vi.mock("../../lib/middleware/utils/crawl-bitly", () => ({}));
vi.mock("../../lib/middleware/utils/resolve-ab-test-url", () => ({
  resolveABTestURL: variant,
}));
vi.mock("@vercel/functions", () => ({
  geolocation: () => ({ country: "US" }),
  ipAddress: () => undefined,
}));

const url = "https://shop.example.org/primary";
const backup = "https://backup.example.org/standby";
const domain = "go.example.org";
const link = {
  id: "link_1",
  projectId: "workspace",
  url,
  fallbackOnFailure: true,
  expiredUrl: backup,
};
const broken = () => ({
  ...link,
  domain,
  project: { plan: "pro" },
  healthStatus: "broken",
  lastCheckedAt: new Date(),
});

async function visit(overrides = {}, query = "", path = "/sale") {
  cache.mockResolvedValue({
    cachedLink: { ...link, ...overrides },
    redisFailOver: false,
  });
  return LinkMiddleware(
    new NextRequest("https://" + domain + path + query, {
      headers: {
        host: domain,
        "user-agent": "Mozilla/5.0 Chrome/135 Safari/537.36",
      },
    }),
    { waitUntil: vi.fn() },
  );
}
beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  lookup.mockReset().mockResolvedValue(broken());
  click.mockReset().mockResolvedValue(undefined);
  variant.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

it("temporarily redirects an opted-in broken link without leaking visitor parameters and records one click", async () => {
  const response = await visit({}, "?token=secret");
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(backup);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(click).toHaveBeenCalledTimes(1);
  expect(click.mock.calls[0][0]).toMatchObject({
    linkId: link.id,
    url: backup,
    workspaceId: link.projectId,
  });
});

it("keeps the regular redirect path free of monitoring queries", async () => {
  const response = await visit({ fallbackOnFailure: undefined });
  expect(response.headers.get("location")).toBe(url);
  expect(lookup).not.toHaveBeenCalled();
});

it.each([
  { healthStatus: "healthy" },
  { healthStatus: "unreachable" },
  { project: { plan: "free" } },
  { project: { plan: "pro", disabledAt: new Date() } },
  { archived: true },
  { disabledAt: new Date() },
  { lastCheckedAt: new Date(0) },
  { lastCheckedAt: null },
  { fallbackOnFailure: false },
  { url: "https://changed.example.org" },
  { projectId: "other" },
  { expiredUrl: "https://go.example.org/sale" },
])("does not route using stale or ineligible state %j", async (live) => {
  lookup.mockResolvedValue({ ...broken(), ...live });
  expect((await visit()).headers.get("location")).toBe(url);
  expect(click).toHaveBeenCalledTimes(1);
});

it("fails open to the primary destination on a monitoring database outage", async () => {
  lookup.mockRejectedValue(new Error("connection closed"));
  expect((await visit()).headers.get("location")).toBe(url);
});

it("keeps password, disabled, expiration and inspection logic ahead of fallback", async () => {
  expect(
    (await visit({ password: true })).headers.get("x-middleware-rewrite"),
  ).toContain("/password/");
  expect(
    (await visit({ disabledAt: new Date() })).headers.get(
      "x-middleware-rewrite",
    ),
  ).toContain("/disabled");
  expect(
    (
      await visit({
        expiresAt: new Date(0),
        expiredUrl: "https://end.example.org/",
      })
    ).headers.get("location"),
  ).toBe("https://end.example.org/");
  expect(
    (await visit({}, "", "/sale+")).headers.get("x-middleware-rewrite"),
  ).toContain("/inspect");
  expect(lookup).not.toHaveBeenCalled();
  expect(click).not.toHaveBeenCalled();
});

it("preserves unaffected country and experiment destinations", async () => {
  const alternate = "https://shop.example.org/alternate";
  expect(
    (await visit({ geo: { US: alternate } })).headers.get("location"),
  ).toBe(alternate);
  variant.mockResolvedValue(alternate);
  expect((await visit()).headers.get("location")).toBe(alternate);
  expect(lookup).not.toHaveBeenCalled();
});
