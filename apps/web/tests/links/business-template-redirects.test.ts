import { buildBusinessDestination } from "@/lib/links/business-templates";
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

beforeEach(() => {
  vi.clearAllMocks();
});

it.each([
  { kind: "whatsapp", phone: "+919876543210", message: "Hello & नमस्ते" },
  { kind: "google-review", place: "ChIJ-12345" },
  { kind: "upi", vpa: "shop@bank", payee: "A+B & Shop 50%", amount: "12.34" },
])(
  "records one click before sending a $kind visitor to the saved destination",
  async (input) => {
    const url = buildBusinessDestination(input);
    getLink.mockResolvedValue({
      cachedLink: { id: "link_5", projectId: "ws_test", url },
    });
    const query =
      input.kind === "upi"
        ? "?pa=another@bank&am=0.01&redir_url=https://example.org"
        : "";
    const req = new NextRequest("https://dub.sh/shop" + query, {
      headers: { host: "dub.sh", "user-agent": "Mozilla/5.0" },
    });
    const waitUntil = vi.fn();
    const response = await LinkMiddleware(req, {
      waitUntil,
    } as unknown as NextFetchEvent);

    expect(recordClick).toHaveBeenCalledTimes(1);
    expect(recordClick).toHaveBeenCalledWith(
      expect.objectContaining({
        linkId: "link_5",
        workspaceId: "ws_test",
        url,
      }),
    );
    expect(waitUntil).toHaveBeenCalledTimes(1);
    if (input.kind === "upi") {
      const rewrite = new URL(response.headers.get("x-middleware-rewrite")!);
      expect(rewrite.pathname).toBe(
        "/custom-uri-scheme/" + encodeURIComponent(url),
      );
      expect(rewrite.search).toBe("");
    } else {
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(url);
    }
  },
);
