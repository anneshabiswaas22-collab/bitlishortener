import { LinkMiddleware } from "@/lib/middleware/link";
import { NextFetchEvent, NextRequest } from "next/server";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { getLink, recordClick, lookup } = vi.hoisted(() => ({
  getLink: vi.fn(),
  recordClick: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("@/lib/api/links/cache", () => ({
  linkCache: { get: getLink, _createStaticPagesCacheKeys: () => "link" },
}));
vi.mock("@/lib/tinybird", () => ({ recordClick }));
vi.mock("@/lib/planetscale", () => ({}));
vi.mock("@/lib/planetscale/connection", () => ({ conn: { execute: lookup } }));
vi.mock("@/lib/upstash", () => ({}));
vi.mock("@/lib/middleware/utils/crawl-bitly", () => ({}));
vi.mock("@/lib/middleware/utils/resolve-ab-test-url", () => ({
  resolveABTestURL: async () => null,
}));
vi.mock("next/headers", () => ({ cookies: async () => new Map() }));
const target = "https://shop.example/offer";
const catalog = [
  { provider: "META", externalId: "123456789" },
  { provider: "META", externalId: "123456780" },
  { provider: "GOOGLE_ADS", externalId: "AW-12345678" },
  { provider: "LINKEDIN", externalId: "222222" },
  { provider: "TIKTOK", externalId: "C123456789ABCDEFGHIJ" },
].map((tag) => ({ ...tag, plan: "business", delayMs: 650, attached: "ln" }));
function visit(
  fields: Record<string, unknown> = {},
  headers: Record<string, string> = {},
  query = "",
  method = "GET",
) {
  getLink.mockResolvedValue({
    cachedLink: {
      id: "ln",
      projectId: "ws",
      url: target,
      hasPixels: true,
      ...fields,
    },
  });
  const req = new NextRequest("https://dub.sh/sale" + query, {
    headers: { host: "dub.sh", "user-agent": "Mozilla/5.0", ...headers },
    method,
  });
  return LinkMiddleware(req, {
    waitUntil: vi.fn(),
  } as unknown as NextFetchEvent);
}
beforeEach(() => {
  vi.resetAllMocks();
  lookup.mockResolvedValue({ rows: catalog });
});
afterEach(() => {
  vi.useRealTimers();
});
it("queues each configured account, loads the SDKs asynchronously and redirects once", async () => {
  const response = await visit({}, {}, "?utm_source=print");
  expect(recordClick).toHaveBeenCalledTimes(1);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("set-cookie")).toContain("dub_id_");
  const html = await response.text();
  const [, nonce, script] = html.match(
    /<script nonce="([^"]+)">([\s\S]*?)<\/script>/,
  )!;
  expect(response.headers.get("content-security-policy")).toContain(
    `'nonce-${nonce}'`,
  );
  expect(html).toContain('<noscript><meta http-equiv="refresh"');
  expect(html).toContain('href="' + target + '?utm_source=print"');
  const loaded: string[] = [];
  const timer = vi.fn();
  const replace = vi.fn();
  const browser: any = {
    setTimeout: timer,
    location: { search: "?utm_source=print", pathname: "/sale", replace },
    history: { replaceState: vi.fn() },
    document: {
      createElement: () => ({}),
      head: {
        appendChild: (s) => {
          expect(s.async).toBe(true);
          loaded.push(s.src);
        },
      },
      getElementById: () => ({ href: target + "?utm_source=print" }),
    },
  };
  browser.window = browser;
  runInNewContext(script, browser);
  expect(loaded).toHaveLength(4);
  expect(new Set(loaded.map((src) => new URL(src).hostname)).size).toBe(4);
  expect(browser.fbq.queue.map((args) => Array.from(args))).toEqual([
    ["init", "123456789"],
    ["init", "123456780"],
    ["track", "PageView"],
  ]);
  expect(Array.from(browser.dataLayer[1])).toEqual(["config", "AW-12345678"]);
  expect(Array.from(browser.ttq[0])).toEqual(["page"]);
  expect(browser._linkedin_data_partner_ids).toEqual(["222222"]);
  expect(browser.history.replaceState).toHaveBeenCalledWith(null, "", "/sale");
  expect(timer.mock.calls[0][1]).toBe(650);
  timer.mock.calls[0][0]();
  expect(replace).toHaveBeenCalledWith(target + "?utm_source=print");
});
it.each([
  ["legacy", { hasPixels: undefined }, {}, "", "GET"],
  ["DNT", {}, { dnt: "1" }, "", "GET"],
  ["GPC", {}, { "sec-gpc": "1" }, "", "GET"],
  ["no-track", {}, {}, "?dub-no-track=1", "GET"],
  ["crawler", {}, { "user-agent": "Googlebot" }, "", "GET"],
  ["HEAD", {}, {}, "", "HEAD"],
] as const)(
  "skips the lookup for %s",
  async (_, fields, headers, query, method) => {
    const response = await visit(fields, headers, query, method);
    expect(lookup).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBe(target);
  },
);
it("leaves password checks ahead of pixel and click tracking", async () => {
  const res = await visit({ password: true });
  expect(res.headers.get("x-middleware-rewrite")).toContain("/password/");
  expect(lookup).not.toHaveBeenCalled();
  expect(recordClick).not.toHaveBeenCalled();
});
it("uses the current workspace-wide quota after a downgrade", async () => {
  lookup.mockResolvedValue({
    rows: catalog.map((p, i) => ({
      ...p,
      plan: "pro",
      attached: i === 4 ? "ln" : null,
    })),
  });
  expect((await visit()).headers.get("location")).toBe(target);
});
it("sends visitors on immediately for removed pixels or database errors", async () => {
  lookup
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(new Error("offline"));
  for (let i = 0; i < 2; i++)
    expect((await visit()).headers.get("location")).toBe(target);
});
it("bounds optional lookup latency", async () => {
  vi.useFakeTimers();
  lookup.mockReturnValue(new Promise(() => {}));
  const res = visit();
  await vi.advanceTimersByTimeAsync(350);
  expect((await res).headers.get("location")).toBe(target);
});
it("keeps markup out of the continuation URL attribute", async () => {
  const res = await visit({
    url: "https://shop.example/?x=%22%3Cscript%3E&y=1",
  });
  expect(await res.text()).toContain("x=%22%3Cscript%3E&amp;y=1");
});

it("continues to the same destination when the browser blocks a vendor script", async () => {
  const html = await (await visit()).text();
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)![1];
  const replace = vi.fn();
  const schedule = vi.fn();
  const environment = {
    setTimeout: schedule,
    location: { replace },
    document: {
      head: {
        appendChild: () => {
          throw new Error("script blocked");
        },
      },
      createElement: () => ({}),
      getElementById: () => ({ href: target }),
    },
  };
  expect(() =>
    runInNewContext(
      script,
      Object.assign(environment, { window: environment }),
    ),
  ).toThrow("script blocked");
  expect(schedule).toHaveBeenCalledTimes(1);
  const [continueToDestination, delay] = schedule.mock.calls[0];
  expect(delay).toBe(650);
  continueToDestination();
  expect(replace).toHaveBeenCalledWith(target);
});
