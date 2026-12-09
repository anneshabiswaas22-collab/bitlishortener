import {
  buildCampaignZip,
  MAX_ROWS,
  parseCampaignCsv,
} from "@/lib/qr/print-campaign";
import { defaultPrintDesign } from "@/lib/qr/print-design";
import JSZip from "jszip";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("parses quoted fields, UTF-8 BOM, existing links and new destinations", () => {
  expect(
    parseCampaignCsv(
      '\uFEFFname,url,shortLink\r\n"Menu, West",,https://go.example/menu\r\nSale,https://www.example.com/deal,',
    ),
  ).toEqual([
    { name: "Menu, West", shortLink: "https://go.example/menu" },
    { name: "Sale", url: "https://www.example.com/deal" },
  ]);
});
it.each([
  "name,other\na,b",
  "url,url\nhttps://example.org,x",
  "url\n",
  "url\nfile:///tmp/a",
  "url,shortLink\nhttps://example.org,https://go.example/a",
  "url\nhttps://user@host.example/a",
  "shortLink\nhttps://go.example/a?utm_source=qr",
  "shortLink\nhttps://go.example/%ff",
  "name,url\na",
  "url\n" + "https://example.org\n".repeat(MAX_ROWS + 1),
])("rejects invalid campaigns before making requests", (csv) => {
  expect(() => parseCampaignCsv(csv)).toThrow();
});

it("uses existing dynamic links and retries partial campaigns without duplicate creation", async () => {
  const rows = parseCampaignCsv(
    "name,shortLink,url\n../../poster,https://go.example/saved,\nposter,,https://example.org/new",
  );
  let stored = false,
    failOnce = true;
  const created: string[] = [];
  const lookups: string[] = [];
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, options?: RequestInit) => {
      const request = new URL(input, "https://app.example");
      expect(request.searchParams.get("workspaceId")).toBe("ws_1");
      const body = options?.body && JSON.parse(String(options.body));
      if (request.pathname === "/api/links/info") {
        lookups.push(request.searchParams.get("externalId")!);
        return stored
          ? Response.json({ shortLink: "https://go.example/created" })
          : new Response(null, { status: 404 });
      }
      if (request.pathname === "/api/links") {
        stored = true;
        created.push(body.externalId);
        return Response.json({ shortLink: "https://go.example/created" });
      }
      expect(request.pathname).toBe("/api/qr/print");
      calls.push(body.key);
      if (failOnce && body.key === "created") {
        failOnce = false;
        return new Response(null, { status: 503 });
      }
      return new Response("<svg/>");
    }),
  );
  const build = () =>
    buildCampaignZip(rows, "ws_1", defaultPrintDesign, "svg", () => {});
  await expect(build()).rejects.toThrow(/row 3/);
  const archive = await JSZip.loadAsync(await (await build()).arrayBuffer());
  const manifest = JSON.parse(
    await archive.file("links.json")!.async("string"),
  );
  expect(Object.keys(archive.files)).toEqual([
    "001--poster.svg",
    "002-poster.svg",
    "links.json",
  ]);
  expect(manifest.map((x) => x.shortLink)).toEqual([
    "https://go.example/saved",
    "https://go.example/created",
  ]);
  expect(created).toHaveLength(1);
  expect(lookups).toEqual(["ext_" + created[0], "ext_" + created[0]]);
  expect(calls).toEqual(["saved", "created", "saved", "created"]);
});

it("stops on permission errors before creating a link", async () => {
  const api = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: { message: "Forbidden" } }, { status: 403 }),
    );
  vi.stubGlobal("fetch", api);
  await expect(
    buildCampaignZip(
      [{ name: "Menu", url: "https://example.org" }],
      "ws",
      defaultPrintDesign,
      "png",
      () => {},
    ),
  ).rejects.toThrow("Forbidden");
  expect(api).toHaveBeenCalledTimes(1);
});
