import { VALID_ANALYTICS_ENDPOINTS } from "@/lib/analytics/constants";
import { getAnalytics } from "@/lib/analytics/get-analytics";
import { database } from "@/lib/analytics/postgres/database";
import { getApiLogById } from "@/lib/api-logs/get-api-log";
import { getApiLogsCount } from "@/lib/api-logs/get-api-logs-count";
import { getApiLogsTimeseries } from "@/lib/api-logs/get-api-logs-timeseries";
import { createAnalyticsProvider, tb } from "@/lib/tinybird/client";
import { deleteTinybirdCustomerEvents } from "@/lib/tinybird/delete-customer-events";
import { getClickEvent } from "@/lib/tinybird/get-click-event";
import { getCustomerEventsTB } from "@/lib/tinybird/get-customer-events-tb";
import { getLeadEvent } from "@/lib/tinybird/get-lead-event";
import { getWebhookEvents } from "@/lib/tinybird/get-webhook-events";
import { getWorkspaceUsage } from "@/lib/tinybird/get-workspace-usage";
import { recordClick } from "@/lib/tinybird/record-click";
import { recordLeadWithTimestamp } from "@/lib/tinybird/record-lead";
import { recordLink } from "@/lib/tinybird/record-link";
import { recordSaleWithTimestamp } from "@/lib/tinybird/record-sale";
import { recordWebhookEvent } from "@/lib/tinybird/record-webhook-event";
import {
  eventsFilterTB,
  parseAnalyticsQuery,
} from "@/lib/zod/schemas/analytics";
import {
  clickEventSchemaTB,
  clickEventSchemaTBEndpoint,
} from "@/lib/zod/schemas/clicks";
import { readFileSync } from "node:fs";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as z from "zod/v4";
import { GET } from "../../../app/api/analytics/route";
import { chart } from "./chart";
import clicks from "./clicks.json";
import reference from "./tinybird.json";

const { url, pending, link } = vi.hoisted(() => {
  const url = process.env.ANALYTICS_TEST_DATABASE_URL;
  // Never derive the test database from the app's own connection string.
  if (url) {
    const db = new URL(url);
    if (
      !["localhost", "127.0.0.1"].includes(db.hostname) ||
      db.pathname !== "/bitli_analytics_test" ||
      db.search
    ) {
      throw new Error("Use a disposable local bitli_analytics_test database");
    }
    vi.stubEnv("ANALYTICS_PROVIDER", "postgres");
    vi.stubEnv("ANALYTICS_DATABASE_URL", url);
  }
  return {
    url,
    pending: [] as Promise<unknown>[],
    link: {
      id: "link_a",
      projectId: "ws_one",
      domain: "go.test",
      key: "shop",
      url: "https://shop.test/",
      createdAt: new Date("2026-02-01Z"),
      folderId: "folder_a",
      tenantId: "tenant_a",
      tags: [{ tag: { id: "tag_a", name: "Spring", color: "blue" } }],
    },
  };
});

vi.mock("@/lib/auth", () => ({ withWorkspace: (handler) => handler }));
vi.mock("@/lib/api/links/get-link-or-throw", () => ({
  getLinkOrThrow: vi.fn(),
}));
vi.mock("@/lib/folder/permissions", () => ({ verifyFolderAccess: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    link: { findMany: async () => [link] },
    tag: { findMany: async () => [link.tags[0].tag] },
    folder: { findMany: async () => [{ id: "folder_a", name: "Products" }] },
  },
}));
vi.mock("@/lib/planetscale", () => ({ conn: { execute: vi.fn() } }));
vi.mock("@/lib/upstash", () => ({ redis: { get: async () => null } }));
vi.mock("@/lib/api/links/record-click-cache", () => ({
  recordClickCache: { get: async () => null, set: vi.fn() },
}));
vi.mock("@/lib/upstash/redis-streams/link-click-events", () => ({
  publishLinkClickEvent: vi.fn(),
}));
vi.mock("@/lib/upstash/redis-streams/workspace-click-events", () => ({
  publishWorkspaceClickEvent: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: (promise: Promise<unknown>) => pending.push(promise),
  geolocation: () => ({ country: "IN", city: "Kolkata" }),
  ipAddress: () => "192.0.2.1",
}));

const range = {
  workspaceId: "ws_one",
  start: new Date("2026-02-01Z"),
  end: new Date("2026-02-04Z"),
};
const clickRows = clicks.map((click, i) => ({
  ...click,
  link_id: link.id,
  workspace_id: link.projectId,
  domain: link.domain,
  key: link.key,
  url: "https://store.test/buy?utm_source=summer+sale&utm_campaign=Launch%21",
  referer_url: "https://shop.test/link?secret=1",
  continent: "AS",
  region: "WB",
  city: "Kolkata",
  latitude: "0",
  longitude: "0",
  device_model: "Pixel",
  device_vendor: "Unknown",
  os: "Android",
  os_version: "14",
  browser: "Chrome",
  browser_version: "121",
  engine: "Blink",
  engine_version: "121",
  cpu_architecture: "x64",
  ua: "Chrome",
  ip: "",
  qr: i === 0 ? 1 : 0,
  bot: 0,
}));

describe.skipIf(!url)("Postgres provider with the dashboard contract", () => {
  const ingest = tb.buildIngestEndpoint({
    datasource: "dub_click_events",
    event: clickEventSchemaTB,
  });
  const schema = readFileSync("prisma/analytics/postgres.sql", "utf8");
  beforeAll(async () => {
    expect(tb.name).toBe("postgres");
    await database().query(schema);
    await database().query(
      "TRUNCATE analytics.events, analytics.links, analytics.logs",
    );
    await recordLink(link as Parameters<typeof recordLink>[0]);
    await ingest([
      ...clickRows,
      { ...clickRows[0], click_id: "other", workspace_id: "ws_other" },
    ]);
    await database().query(schema);
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await database().end();
    vi.unstubAllEnvs();
  });

  it.each(["count", "timeseries", "countries", "devices", "referers"] as const)(
    "matches the v4 Tinybird %s pipe on the same clicks",
    async (groupBy) => {
      vi.stubEnv("TINYBIRD_API_URL", "https://tinybird.invalid");
      const request = vi.fn(async (endpoint: URL) => {
        expect(endpoint.searchParams.get("groupBy")).toBe(groupBy);
        expect(endpoint.searchParams.get("workspaceId")).toBe("ws_one");
        expect(endpoint.pathname).toBe(
          `/v0/pipes/v4_${["count", "timeseries"].includes(groupBy) ? groupBy : "group_by"}.json`,
        );
        return Response.json({ meta: [], data: reference[groupBy] });
      });
      vi.stubGlobal("fetch", request);
      const params = { ...range, event: "clicks" as const, groupBy };
      const expected = await getAnalytics(
        params,
        createAnalyticsProvider("tinybird"),
      );
      const actual = await getAnalytics(params);
      expect(request).toHaveBeenCalledTimes(1);
      expect(actual).toEqual(expected);
      if (groupBy === "timeseries") {
        const svg = chart(actual);
        expect(svg).toContain("<svg");
        expect(svg).toMatch(/<path[^>]* d="M[^"]+L/);
        expect(svg).not.toContain("NaN");
        expect(svg).toEqual(chart(expected));
      }
    },
  );

  it("deduplicates concurrent retries and keeps workspace and folder filters scoped", async () => {
    await Promise.all([ingest(clickRows), ingest(clickRows)]);
    const count = (params: Record<string, string>) =>
      getAnalytics({ ...parseAnalyticsQuery(params), ...range });
    expect(await count({})).toMatchObject({ clicks: 4 });
    expect(
      await count({
        tagId: "tag_a",
        folderId: "folder_a",
        tenantId: "tenant_a",
        domain: "go.test",
      }),
    ).toMatchObject({ clicks: 4 });
    expect(await count({ folderId: "other", linkId: "link_a" })).toMatchObject({
      clicks: 0,
    });
    expect(
      await count({
        country: "-US",
        device: "mobile,tablet",
        referer: "shop.test",
        utm_source: "summer sale",
      }),
    ).toMatchObject({ clicks: 3 });
    expect(await count({ country: "IN' OR true --" })).toMatchObject({
      clicks: 0,
    });
    expect(await count({ linkId: "-link_a" })).toMatchObject({ clicks: 0 });
    expect(await count({ qr: "true" })).toMatchObject({ clicks: 1 });
    expect(await count({ root: "true" })).toMatchObject({ clicks: 0 });
    expect(await count({ region: "IN-WB" })).toMatchObject({ clicks: 3 });
    await expect(
      getAnalytics({ event: "clicks", groupBy: "count" }),
    ).rejects.toThrow("workspace");
    expect(
      await getAnalytics({
        ...range,
        linkId: "link_a",
        interval: "all",
        start: null,
        end: null,
        groupBy: "count",
        event: "clicks",
        isDeprecatedClicksEndpoint: true,
      }),
    ).toBe(4);
  });

  it("preserves click lookup, link metadata updates and empty buckets", async () => {
    expect(await getClickEvent({ clickId: "one" })).toMatchObject({
      trigger: "qr",
      qr: 1,
      timestamp: "2026-02-01 00:00:00.000",
    });
    expect(
      await getAnalytics({ ...range, groupBy: "top_domains" }),
    ).toMatchObject([{ domain: "go.test", clicks: 4 }]);
    const changed = { ...link, domain: "other.test" } as Parameters<
      typeof recordLink
    >[0];
    await recordLink(changed);
    expect(
      await getAnalytics({ ...range, groupBy: "top_domains" }),
    ).toMatchObject([{ domain: "other.test", clicks: 4 }]);
    await recordLink(changed, { deleted: true });
    expect(await getAnalytics({ ...range, groupBy: "top_domains" })).toEqual(
      [],
    );
    await recordLink(link as Parameters<typeof recordLink>[0]);
    const report = await getWorkspaceUsage({ ...range, resource: "events" });
    expect(report.map((r) => r.value)).toEqual([2, 0, 1, 1]);
    const created = await getWorkspaceUsage({ ...range, resource: "links" });
    expect(created.map((r) => r.value)).toEqual([1, 0, 0, 0]);
  });

  it("applies time zones and fills the spring and autumn DST transitions", async () => {
    for (const [day, hours] of [
      ["2026-03-08", 23],
      ["2026-11-01", 25],
    ] as const) {
      const noon = new Date(day + "T12:00:00Z");
      const data = await getAnalytics({
        ...range,
        start: noon,
        end: noon,
        timezone: "America/New_York",
        groupBy: "timeseries",
      });
      expect(data).toHaveLength(hours);
      expect(new Set(data.map((d) => d.start)).size).toBe(hours);
    }
    const series = await getAnalytics({
      ...range,
      timezone: "Asia/Kolkata",
      groupBy: "timeseries",
    });
    expect(series[0]).toMatchObject({
      start: "2026-01-31T18:30:00.000+0000",
      clicks: 2,
    });
  });

  it("paginates raw events with processed referrer and region fields", async () => {
    const query = tb.buildPipe({
      pipe: "v4_events",
      parameters: eventsFilterTB,
      data: clickEventSchemaTBEndpoint,
    });
    const { data } = await query({
      workspaceId: "ws_one",
      eventType: "clicks",
      limit: 1,
      offset: 1,
      order: "asc",
      start: "2026-02-01 00:00:00",
      end: "2026-02-04 23:59:59",
    });
    expect(data).toMatchObject([
      {
        click_id: "two",
        region_processed: "IN-WB",
        referer_url_processed: "https://shop.test/link",
      },
    ]);
  });

  it("attributes conversions, prices in cents, filters metadata, and erases customer events", async () => {
    const lead = {
      ...clickRows[0],
      customer_id: "cus_test",
      event_id: "lead",
      event_name: "Signup",
      metadata: '{"seats":3}',
    };
    await recordLeadWithTimestamp(lead);
    expect(
      await getLeadEvent({ customerId: "cus_test", eventName: "Signup" }),
    ).toMatchObject({ event_id: "lead" });
    const sale = {
      ...lead,
      amount: 2500,
      event_id: "sale_1",
      event_name: "Purchase",
    };
    await recordSaleWithTimestamp([
      sale,
      { ...sale, event_id: "sale_2", timestamp: clickRows[1].timestamp },
    ]);
    expect(
      await getAnalytics({ ...range, groupBy: "count", event: "composite" }),
    ).toEqual({ clicks: 4, leads: 1, sales: 2, saleAmount: 5000 });
    expect(
      await getAnalytics({
        ...range,
        groupBy: "count",
        event: "sales",
        saleType: "recurring",
        query: "metadata['seats']>=2",
      }),
    ).toMatchObject({ sales: 1, saleAmount: 2500 });
    expect(
      await getAnalytics({
        ...range,
        groupBy: "count",
        event: "sales",
        query: "metadata['seats']>4",
      }),
    ).toMatchObject({ sales: 0 });
    const customer = { customerId: "cus_test" };
    expect(
      (await getCustomerEventsTB(customer)).data.map((d) => d.event),
    ).toEqual(["sale", "sale", "lead", "click"]);
    await deleteTinybirdCustomerEvents(customer);
    expect((await getCustomerEventsTB(customer)).data).toEqual([]);
    expect(
      await getAnalytics({ ...range, groupBy: "count", event: "composite" }),
    ).toEqual({ clicks: 4, leads: 0, sales: 0, saleAmount: 0 });
  });

  it("validates every dashboard dimension with the common response schemas", async () => {
    for (const groupBy of VALID_ANALYTICS_ENDPOINTS) {
      const result = await getAnalytics({
        ...range,
        event: "composite",
        groupBy,
      });
      if (groupBy !== "count") expect(Array.isArray(result)).toBe(true);
    }
  });

  it("keeps API and webhook logs on Postgres too", async () => {
    const send = tb.buildIngestEndpoint({
      datasource: "dub_api_logs",
      event: z.record(z.string(), z.unknown()),
    });
    const params = {
      workspaceId: "ws_one",
      start: "2026-02-01 00:00:00",
      end: "2026-02-01 02:00:00",
    };
    await send({
      id: "req_one",
      workspace_id: "ws_one",
      timestamp: params.start,
      method: "POST",
      path: "/links",
      route_pattern: "/links",
      status_code: 201,
      duration: 1,
      user_agent: "",
      request_body: "{}",
      response_body: "{}",
      query_params: "",
      token_id: "",
      user_id: "",
      request_type: "api",
    });
    expect(
      await getApiLogById({ workspaceId: "ws_other", id: "req_one" }),
    ).toBeNull();
    expect(
      await getApiLogById({ workspaceId: "ws_one", id: "req_one" }),
    ).toMatchObject({ method: "POST" });
    expect(await getApiLogsCount({ ...params, groupBy: "statusCode" })).toEqual(
      [{ statusCode: 201, count: 1 }],
    );
    const series = await getApiLogsTimeseries({
      ...params,
      timezone: "UTC",
      granularity: "hour",
    });
    expect(series[0].status2xx).toBe(1);
    await recordWebhookEvent({
      event_id: "evt",
      webhook_id: "wh_1",
      message_id: "msg",
      event: "link.created",
      url: "https://example.com",
      http_status: 200,
      request_body: "{}",
      response_body: "",
    });
    expect(
      (await getWebhookEvents({ webhookId: "wh_1" })).data[0],
    ).toMatchObject({ message_id: "msg" });
  });

  it("checks quota and plan before serving the workspace analytics route", async () => {
    const request = GET as unknown as (input: object) => Promise<Response>;
    const workspace = {
      id: "ws_one",
      plan: "free",
      usage: 4,
      usageLimit: 10,
      createdAt: new Date("2022-01-01Z"),
    };
    const searchParams = {
      groupBy: "countries",
      start: "2026-02-01",
      end: "2026-02-04",
      workspaceId: "ws_other",
    };
    const result = await request({ workspace, params: {}, searchParams });
    expect(await result.json()).toMatchObject([
      { country: "IN", clicks: 3 },
      { country: "US", clicks: 1 },
    ]);
    await expect(
      request({ workspace, params: {}, searchParams: { interval: "90d" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      request({
        workspace: { ...workspace, usage: 11 },
        params: {},
        searchParams,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("only trusts an explicitly configured VPS proxy for geography", async () => {
    vi.stubEnv("VERCEL", "0");
    const run = async (id: string, value: string) =>
      recordClick({
        req: new Request("https://go.test/shop", {
          headers: {
            "x-analytics-country": value,
            "user-agent": "Mozilla/5.0 Chrome/110.0",
          },
        }),
        clickId: id,
        workspaceId: "ws_geo",
        linkId: link.id,
        domain: link.domain,
        key: link.key,
        url: link.url,
        timestamp: clickRows[0].timestamp,
        skipRatelimit: true,
      });
    vi.stubEnv("ANALYTICS_TRUST_COUNTRY_HEADER", "0");
    expect(await run("untrusted", "US")).toMatchObject({
      country: "Unknown",
      ip: "",
    });
    vi.stubEnv("ANALYTICS_TRUST_COUNTRY_HEADER", "1");
    expect(await run("trusted", "in")).toMatchObject({ country: "IN", ip: "" });
    expect(await run("malformed", "bad")).toMatchObject({ country: "Unknown" });
    await Promise.all(pending);
    expect(
      await getAnalytics({
        ...range,
        workspaceId: "ws_geo",
        groupBy: "countries",
      }),
    ).toMatchObject([{ country: "IN", clicks: 1 }]);
  });

  it("records a real redirect click, while respecting opt-out and bot detection", async () => {
    vi.stubEnv("VERCEL", "1");
    const record = (query: string) =>
      recordClick({
        req: new Request(`https://go.test/shop?${query}`, {
          headers: {
            "user-agent": "Mozilla/5.0 Chrome/110.0",
            referer: "https://blog.test/page",
          },
        }),
        clickId: "from-redirect",
        workspaceId: "ws_redirect",
        linkId: link.id,
        domain: link.domain,
        key: link.key,
        url: link.url,
        timestamp: clickRows[0].timestamp,
        skipRatelimit: true,
      });
    expect(await record("dub-no-track=1")).toBeNull();
    expect(await record("bot=1")).toBeNull();
    expect(await record("qr=1")).toMatchObject({ trigger: "qr" });
    await Promise.all(pending);
    expect(
      await getAnalytics({
        ...range,
        workspaceId: "ws_redirect",
        groupBy: "referers",
        event: "clicks",
      }),
    ).toMatchObject([{ referer: "blog.test", clicks: 1 }]);
  });
});
