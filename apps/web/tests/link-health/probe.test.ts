import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { validHealthFallback } from "../../lib/api/links/health";
import { probeLink } from "../../lib/cron/probe-link";
import { getPlanCapabilities } from "../../lib/plan-capabilities";
import { samplePayload } from "../../lib/webhook/sample-events/payload";
import { webhookEventSchema } from "../../lib/webhook/schemas";
import { getAvailableWebhookTriggers } from "../../lib/webhook/utils";
import {
  createLinkBodySchema,
  updateLinkBodySchema,
} from "../../lib/zod/schemas/links";

const fetchNode = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api/safe-fetch-node", () => ({ safeFetchNode: fetchNode }));
vi.mock("server-only", () => ({}));
const url = "https://merchant.example.org/sale";
beforeEach(() => {
  fetchNode.mockReset();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("uses a single timeout-bounded, redirect-limited HEAD on success", async () => {
  fetchNode.mockResolvedValue(new Response(null, { status: 204 }));
  expect(await probeLink(url)).toEqual({
    healthStatus: "healthy",
    lastStatusCode: 204,
  });
  expect(fetchNode).toHaveBeenCalledTimes(1);
  expect(fetchNode).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ method: "HEAD" }),
    { timeoutMs: 3500, maxRedirects: 5 },
  );
});

it.each([
  [405, 200, "healthy"],
  [403, 204, "healthy"],
  [503, 200, "healthy"],
  [404, 404, "broken"],
  [500, 502, "broken"],
])(
  "confirms HEAD %i via GET %i and releases the body",
  async (first, last, expected) => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    fetchNode
      .mockResolvedValueOnce({ status: first })
      .mockResolvedValueOnce({ status: last, body: { cancel } });
    const probe = probeLink(url);
    await vi.runAllTimersAsync();
    expect(await probe).toEqual({
      healthStatus: expected,
      lastStatusCode: last,
    });
    expect(fetchNode.mock.calls.map(([, init]) => init.method)).toEqual([
      "HEAD",
      "GET",
    ]);
    expect(cancel).toHaveBeenCalledOnce();
  },
);

it("does not confuse timeouts or blocked destinations with confirmed HTTP failures", async () => {
  fetchNode.mockRejectedValue(new Error("timeout"));
  const probe = probeLink(url);
  await vi.runAllTimersAsync();
  expect(await probe).toEqual({
    healthStatus: "unreachable",
    lastStatusCode: null,
  });
  expect(fetchNode).toHaveBeenCalledTimes(2);
});

it.each(["", "mailto:a@example.org", "tel:123", "https://u:p@example.org"])(
  "skips non-web and credentialed URLs %s",
  async (value) => {
    expect((await probeLink(value)).healthStatus).toBe("unknown");
    expect(fetchNode).not.toHaveBeenCalled();
  },
);

it.each([
  "pro",
  "business",
  "agency",
  "business plus",
  "enterprise",
  "advanced",
])("monitors %s", (plan) => {
  expect(getPlanCapabilities(plan).canMonitorLinks).toBe(true);
});
it.each(["free", undefined, "other"])("fails closed for plan %s", (plan) => {
  expect(getPlanCapabilities(plan).canMonitorLinks).toBe(false);
});

it("rejects direct loops, credentials and duplicate targets", () => {
  const input = { domain: "short.example.org", key: "sale", url };
  for (const expiredUrl of [
    url,
    url + "#top",
    "https://short.example.org/Sale?loop=yes",
    "https://short.example.org/%73ale/",
    "mailto:x@y.test",
    "https://u:p@example.org",
    null,
  ]) {
    expect(validHealthFallback({ ...input, expiredUrl })).toBe(false);
  }
  expect(
    validHealthFallback({ ...input, expiredUrl: "https://backup.example.org" }),
  ).toBe(true);
});

it("permits an explicit opt-in but strips client-supplied results and delivery flags", () => {
  const input = {
    url,
    fallbackOnFailure: true,
    healthStatus: "broken",
    lastStatusCode: 503,
    lastCheckedAt: new Date(),
    brokenEmailSent: true,
    expiryWebhookSentFor: new Date(),
  };
  for (const schema of [createLinkBodySchema, updateLinkBodySchema]) {
    const output = schema.parse(input);
    expect(output.fallbackOnFailure).toBe(true);
    for (const field of [
      "healthStatus",
      "lastStatusCode",
      "lastCheckedAt",
      "brokenEmailSent",
      "expiryWebhookSentFor",
    ])
      expect(output).not.toHaveProperty(field);
  }
  expect(updateLinkBodySchema.parse({ title: "Untouched" })).not.toHaveProperty(
    "fallbackOnFailure",
  );
});

it.each(["link.broken", "link.expiring"] as const)(
  "publishes a selectable, valid example of %s",
  (event) => {
    expect(getAvailableWebhookTriggers()).toContain(event);
    const body = {
      id: "evt_test",
      event,
      data: samplePayload[event],
      createdAt: new Date().toISOString(),
    };
    expect(webhookEventSchema.parse(body)).toEqual(body);
  },
);
