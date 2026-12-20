import {
  RetryableShopifyOrderError,
  ShopifyError,
} from "@/lib/integrations/shopify/error";
import { processShopifyOrderJob } from "@/lib/jobs/handlers/process-shopify-order-job";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captureWebhookLog: vi.fn(),
  createShopifyLead: vi.fn(),
  createShopifySale: vi.fn(),
  findCustomer: vi.fn(),
  findWorkspace: vi.fn(),
  flush: vi.fn(),
  getLeadEvent: vi.fn(),
}));

vi.mock("@/lib/api-logs/capture-webhook-log", () => ({
  captureWebhookLog: mocks.captureWebhookLog,
}));
vi.mock("@/lib/axiom/server", () => ({
  logger: { flush: mocks.flush },
}));
vi.mock("@/lib/integrations/shopify/create-lead", () => ({
  createShopifyLead: mocks.createShopifyLead,
}));
vi.mock("@/lib/integrations/shopify/create-sale", () => ({
  createShopifySale: mocks.createShopifySale,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findUniqueOrThrow: mocks.findWorkspace },
    customer: { findUnique: mocks.findCustomer },
  },
}));
vi.mock("@/lib/tinybird", () => ({
  getLeadEvent: mocks.getLeadEvent,
}));
vi.mock("@/lib/cron", () => ({ qstash: {} }));

const payload = {
  order: {
    checkout_token: "shopify-checkout",
    confirmation_number: "shopify-order",
    customer: { id: 123 },
    current_subtotal_price_set: {
      shop_money: { amount: "12.00", currency_code: "USD" },
    },
    discount_codes: [],
  },
  clickId: null,
  workspaceId: "ws_shopify",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findWorkspace.mockResolvedValue({
    id: payload.workspaceId,
    webhookEnabled: true,
  });
  mocks.findCustomer.mockResolvedValue({ id: "cus_shopify" });
  mocks.getLeadEvent.mockResolvedValue({ link_id: "link_shopify" });
});

it("retries a missing attributed lead before writing a lead or sale", async () => {
  mocks.getLeadEvent.mockResolvedValueOnce(null);

  await expect(processShopifyOrderJob.execute(payload)).rejects.toThrow(
    RetryableShopifyOrderError,
  );
  expect(mocks.createShopifyLead).not.toHaveBeenCalled();
  expect(mocks.createShopifySale).not.toHaveBeenCalled();
  expect(mocks.captureWebhookLog).toHaveBeenCalledWith(
    expect.objectContaining({ statusCode: 500 }),
  );
});

it("acknowledges intentionally skipped orders without retrying", async () => {
  mocks.createShopifySale.mockRejectedValueOnce(
    new ShopifyError("Order has already been processed"),
  );

  await expect(
    processShopifyOrderJob.execute(payload),
  ).resolves.toBeUndefined();
  expect(mocks.captureWebhookLog).toHaveBeenCalledWith(
    expect.objectContaining({ statusCode: 400 }),
  );
});

it("avoids retrying a failure that may have occurred after a sale write", async () => {
  mocks.createShopifySale.mockRejectedValueOnce(
    new Error("Unable to update sales totals"),
  );

  await expect(
    processShopifyOrderJob.execute(payload),
  ).resolves.toBeUndefined();
  expect(mocks.captureWebhookLog).toHaveBeenCalledWith(
    expect.objectContaining({ statusCode: 500 }),
  );
});

it("acknowledges a successful order even if webhook logging fails", async () => {
  mocks.createShopifySale.mockResolvedValueOnce({
    saleData: { event_id: "sale_shopify" },
  });
  mocks.captureWebhookLog.mockRejectedValueOnce(new Error("Log unavailable"));

  await expect(
    processShopifyOrderJob.execute(payload),
  ).resolves.toBeUndefined();
  expect(mocks.captureWebhookLog).toHaveBeenCalledTimes(1);
  expect(mocks.captureWebhookLog).toHaveBeenCalledWith(
    expect.objectContaining({
      statusCode: 200,
      responseBody: expect.objectContaining({
        message: "Sale has been tracked for this order.",
      }),
    }),
  );
});
