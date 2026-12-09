import { LinkMiddleware } from "@/lib/middleware/link";
import { NextFetchEvent, NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const { getLink, recordClick } = vi.hoisted(() => ({
  getLink: vi.fn(),
  recordClick: vi.fn(),
}));
vi.mock("@/lib/api/links/cache", () => ({
  linkCache: { get: getLink, _createStaticPagesCacheKeys: () => "link" },
}));
vi.mock("@/lib/tinybird", () => ({ recordClick }));
vi.mock("@/lib/planetscale", () => ({}));
vi.mock("@/lib/upstash", () => ({}));
vi.mock("@/lib/middleware/utils/crawl-bitly", () => ({}));
vi.mock("@/lib/middleware/utils/resolve-ab-test-url", () => ({
  resolveABTestURL: async () => null,
}));
vi.mock("next/headers", () => ({ cookies: async () => new Map() }));

const safari =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const chrome =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const url = "https://www.amazon.in/dp/B012345678?tag=shop-21";
const finalUrl = url + "&utm_source=video";

beforeEach(() => {
  vi.clearAllMocks();
});

function visit(ua: string, fields: Record<string, unknown>, method = "GET") {
  getLink.mockResolvedValue({
    cachedLink: { id: "link_7", projectId: "ws_test", url, ...fields },
  });
  const req = new NextRequest("https://dub.sh/shop?utm_source=video", {
    method,
    headers: { host: "dub.sh", "user-agent": ua },
  });
  return LinkMiddleware(req, {
    waitUntil: vi.fn(),
  } as unknown as NextFetchEvent);
}

it.each([
  ["iOS Safari", safari, "ios"],
  ["Android Chrome", chrome, "android"],
  ["Instagram on Android", chrome + " Instagram 340.0.0.0", "android"],
])("hands %s the resolved URL and records one click", async (_, ua, device) => {
  const response = await visit(ua, { smartAppOpen: true });
  const rewrite = new URL(response.headers.get("x-middleware-rewrite")!);
  expect(rewrite.pathname).toBe("/smart-app-open");
  expect(rewrite.searchParams.get("device")).toBe(device);
  expect(rewrite.searchParams.get("destination")).toBe(finalUrl);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("set-cookie")).toContain("dub_id_");
  expect(recordClick).toHaveBeenCalledTimes(1);
  expect(recordClick).toHaveBeenCalledWith(
    expect.objectContaining({ linkId: "link_7", url: finalUrl }),
  );
});

it.each([
  ["a legacy link", safari, {}, "GET"],
  ["an opted-out link", chrome, { smartAppOpen: false }, "GET"],
  [
    "a desktop visitor",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    { smartAppOpen: true },
    "GET",
  ],
  ["a mobile crawler", chrome + " Googlebot", { smartAppOpen: true }, "GET"],
  ["a HEAD request", safari, { smartAppOpen: true }, "HEAD"],
] as const)(
  "retains the web redirect for %s",
  async (_, ua, fields, method) => {
    const response = await visit(ua, fields, method);
    expect(response.headers.get("location")).toBe(finalUrl);
    expect(response.status).toBe(302);
  },
);

it("prioritizes an explicit device target", async () => {
  const response = await visit(safari, {
    smartAppOpen: true,
    ios: "https://example.org/ios",
  });
  expect(response.headers.get("location")).toBe(
    "https://example.org/ios?utm_source=video",
  );
});

it("requires the password before exposing the destination or counting the click", async () => {
  const response = await visit(chrome, { smartAppOpen: true, password: true });
  expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe(
    "/password/link_7",
  );
  expect(recordClick).not.toHaveBeenCalled();
});
