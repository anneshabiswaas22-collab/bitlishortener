import { trackLead } from "@/lib/api/conversions/track-lead";
import { queueGoogleAdsConversionUpload } from "@/lib/integrations/google-ads/upload-conversion";
import { prisma } from "@/lib/prisma";
import { getClickEvent, recordLead } from "@/lib/tinybird";
import { redis } from "@/lib/upstash";
import { waitUntil } from "@vercel/functions";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/customers/get-or-create-customer", () => ({
  getOrCreateCustomer: vi.fn(),
}));
vi.mock("@/lib/integrations/google-ads/upload-conversion", () => ({
  queueGoogleAdsConversionUpload: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    customer: { findUnique: vi.fn() },
    link: { findUnique: vi.fn(), update: vi.fn() },
    project: { update: vi.fn() },
  },
}));
vi.mock("@/lib/storage", () => ({
  isStored: vi.fn(),
  storage: {},
}));
vi.mock("@/lib/tinybird", () => ({
  getClickEvent: vi.fn(),
  recordLead: vi.fn(),
}));
vi.mock("@/lib/upstash", () => ({
  redis: { set: vi.fn() },
}));
vi.mock("@/lib/webhook/publish", () => ({
  sendWorkspaceWebhook: vi.fn(),
}));
vi.mock("@/lib/webhook/transform", () => ({
  transformLeadEventData: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn(),
}));

describe("trackLead event payloads", () => {
  it("reuses the first recorded lead in the wait cache and conversion upload", async () => {
    const customer = {
      id: "cus_test",
      name: "Example Customer",
      email: null,
      avatar: null,
      externalId: "external_test",
    };
    const link = {
      id: "link_test",
      domain: "dub.sh",
      key: "lead-test",
      url: "https://example.com",
      shortLink: "https://dub.sh/lead-test",
      projectId: "ws_test",
      tenantId: null,
      externalId: null,
      disabledAt: null,
    };
    vi.mocked(prisma.customer.findUnique).mockResolvedValue(
      customer as Awaited<ReturnType<typeof prisma.customer.findUnique>>,
    );
    vi.mocked(prisma.link.findUnique).mockResolvedValue(
      link as Awaited<ReturnType<typeof prisma.link.findUnique>>,
    );
    vi.mocked(getClickEvent).mockResolvedValue({
      click_id: "click_test",
      link_id: link.id,
      timestamp: "2026-11-29 08:00:00",
      url: link.url,
    } as Awaited<ReturnType<typeof getClickEvent>>);
    vi.mocked(redis.set).mockResolvedValue("OK");

    await trackLead({
      clickId: "click_test",
      eventName: "Trial Started",
      customerExternalId: customer.externalId,
      mode: "wait",
      eventQuantity: 3,
      workspace: {
        id: link.projectId,
        stripeConnectId: null,
        webhookEnabled: false,
      },
    });
    await Promise.all(vi.mocked(waitUntil).mock.calls.map(([task]) => task));

    const events = vi.mocked(recordLead).mock.calls[0][0];
    expect(events).toHaveLength(3);
    if (!Array.isArray(events)) {
      throw new Error("Expected multiple recorded events");
    }
    expect(new Set(events.map((event) => event.event_id)).size).toBe(3);
    expect(redis.set).toHaveBeenCalledWith("leadCache:cus_test", events[0], {
      ex: 300,
    });
    expect(redis.set).toHaveBeenCalledWith(
      "leadCache:cus_test:trial-started",
      events[0],
      { ex: 300 },
    );
    expect(queueGoogleAdsConversionUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: events[0].event_id,
        conversionCount: 3,
      }),
    );
  });
});
