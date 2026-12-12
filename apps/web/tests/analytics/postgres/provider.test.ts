import { validDateRangeForPlan } from "@/lib/analytics/utils/valid-date-range-for-plan";
import { withTinybirdTimeout } from "@/lib/analytics/utils/with-tinybird-timeout";
import { createAnalyticsProvider } from "@/lib/tinybird/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/v4";

vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("deployment analytics selection", () => {
  it("defaults to Tinybird and rejects unknown stores", () => {
    vi.stubEnv("ANALYTICS_PROVIDER", undefined);
    expect(createAnalyticsProvider().name).toBe("tinybird");
    vi.stubEnv("ANALYTICS_PROVIDER", "postgres");
    expect(createAnalyticsProvider().name).toBe("postgres");
    expect(() => createAnalyticsProvider("unknown")).toThrow(
      "ANALYTICS_PROVIDER",
    );
  });

  it("fails closed without a dedicated Postgres URL", async () => {
    vi.stubEnv("ANALYTICS_DATABASE_URL", "");
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const query = createAnalyticsProvider("postgres").buildPipe({
      pipe: "get_click_event",
      parameters: z.object({ clickId: z.string() }),
      data: z.object({}),
    });
    await expect(query({ clickId: "click" })).rejects.toThrow(
      "ANALYTICS_DATABASE_URL",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("preserves the Tinybird event endpoint and validates batches before sending", async () => {
    vi.stubEnv("TINYBIRD_API_URL", "https://tinybird.invalid");
    vi.stubEnv("TINYBIRD_API_KEY", "test-only");
    const request = vi
      .fn()
      .mockResolvedValue(
        Response.json({ successful_rows: 2, quarantined_rows: 0 }),
      );
    vi.stubGlobal("fetch", request);
    const send = createAnalyticsProvider("tinybird").buildIngestEndpoint({
      datasource: "dub_click_events",
      event: z.object({ click_id: z.string().min(1) }),
      wait: true,
    });
    await expect(
      send([{ click_id: "valid" }, { click_id: "" }]),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    await send([{ click_id: "a" }, { click_id: "b" }]);
    const [url, options] = request.mock.calls[0];
    expect(url.toString()).toBe(
      "https://tinybird.invalid/v0/events?name=dub_click_events&wait=true",
    );
    expect(options.body).toBe('{"click_id":"a"}\n{"click_id":"b"}');
    expect(options.headers.Authorization).toBe("Bearer test-only");
  });

  it("maps a Postgres statement timeout to the existing range error", async () => {
    const timeout = Object.assign(new Error("statement timeout"), {
      code: "57014",
    });
    await expect(
      withTinybirdTimeout(Promise.reject(timeout)),
    ).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe.each(["tinybird", "postgres"])("%s analytics history", (provider) => {
  it.each([
    ["free", "30d", true],
    ["free", "90d", false],
    ["free", "qtd", false],
    ["pro", "1y", true],
    ["pro", "all", false],
    ["business", "all", true],
    ["agency", "all", true],
  ] as const)("gates %s %s", (plan, interval, valid) => {
    vi.stubEnv("ANALYTICS_PROVIDER", provider);
    expect(
      validDateRangeForPlan({
        plan,
        interval,
        dataAvailableFrom: new Date("2022-01-01Z"),
        end: new Date("2026-06-20Z"),
      }).valid,
    ).toBe(valid);
  });
});
