import { paddleGateway, paddleInvoice } from "@/lib/billing/paddle";
import { quoteOffer } from "@/lib/billing/providers";
import { razorpayGateway } from "@/lib/billing/razorpay";
import { stripeGateway } from "@/lib/billing/stripe";
import { stripe } from "@/lib/stripe";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const input = {
  reference: "attempt1",
  price: "price_123",
  email: "billing@example.test",
  period: "monthly" as const,
  returnUrl: "https://app.example.test/billing",
};
function mockApi(...payloads: unknown[]) {
  const fetcher = vi.fn(async () => Response.json(payloads.shift() ?? {}));
  vi.stubGlobal("fetch", fetcher);
  return vi.mocked(fetch) as typeof fetch & {
    mock: { calls: [string, RequestInit][] };
  };
}
it("creates a Stripe-hosted recurring checkout with a stable idempotency key", async () => {
  const create = vi
    .spyOn(stripe.checkout.sessions, "create")
    .mockResolvedValue({
      id: "cs_1",
      url: "https://checkout.stripe.com/session",
    } as never);
  expect((await stripeGateway.checkout(input)).id).toBe("cs_1");
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      client_reference_id: "attempt1",
      mode: "subscription",
      subscription_data: { metadata: { bitli_contract: "attempt1" } },
    }),
    { idempotencyKey: "attempt1" },
  );
});
it("creates a Razorpay checkout and schedules changes at the cycle boundary", async () => {
  const call = mockApi(
    { id: "sub_1", short_url: "https://rzp.io/r/test" },
    {},
    {},
  );
  await razorpayGateway.checkout(input);
  await razorpayGateway.change("sub_1", "plan_2");
  await razorpayGateway.cancel("sub_1");
  expect(JSON.parse(call.mock.calls[0][1].body as string)).toMatchObject({
    plan_id: "price_123",
    notes: { bitli_contract: "attempt1" },
    customer_notify: 0,
  });
  expect(JSON.parse(call.mock.calls[1][1].body as string)).toMatchObject({
    plan_id: "plan_2",
    schedule_change_at: "cycle_end",
  });
  expect(JSON.parse(call.mock.calls[2][1].body as string)).toEqual({
    cancel_at_cycle_end: 1,
  });
});
it("uses Paddle sandbox checkout, subscription change and cancellation APIs", async () => {
  vi.stubEnv("NEXT_PUBLIC_PADDLE_ENVIRONMENT", "sandbox");
  const call = mockApi(
    {
      data: { id: "txn_1", checkout: { url: "https://checkout.example/test" } },
    },
    { data: {} },
    { data: {} },
  );
  await paddleGateway.checkout(input);
  await paddleGateway.change("sub_1", "pri_2");
  await paddleGateway.cancel("sub_1");
  expect(call.mock.calls[0][0]).toBe(
    "https://sandbox-api.paddle.com/transactions",
  );
  expect(JSON.parse(call.mock.calls[0][1].body as string)).toMatchObject({
    items: [{ price_id: "price_123", quantity: 1 }],
    custom_data: { bitli_contract: "attempt1" },
  });
  expect(JSON.parse(call.mock.calls[1][1].body as string)).toMatchObject({
    on_payment_failure: "prevent_change",
  });
  expect(JSON.parse(call.mock.calls[2][1].body as string)).toEqual({
    effective_from: "next_billing_period",
  });
});
it("validates the offered billing interval against the provider's actual price", async () => {
  mockApi(
    {
      item: { amount: 49900, currency: "INR" },
      period: "monthly",
      interval: 1,
    },
    {
      item: { amount: 49900, currency: "INR" },
      period: "monthly",
      interval: 1,
    },
  );
  const offer = {
    plan: "pro" as const,
    period: "monthly" as const,
    price: "plan1",
  };
  expect(await quoteOffer("razorpay", offer)).toEqual({
    amount: 49900,
    currency: "INR",
  });
  await expect(
    quoteOffer("razorpay", { ...offer, period: "yearly" }),
  ).rejects.toThrow();
});
it("keeps receipt history scoped to the subscription and preserves INR and minor units", async () => {
  mockApi({
    items: [
      {
        id: "inv_1",
        subscription_id: "s1",
        amount: 49900,
        currency: "INR",
        created_at: 123,
        status: "paid",
        short_url: "https://rzp.io/receipt",
      },
      { subscription_id: "other" },
    ],
  });
  expect(await razorpayGateway.invoices("s1")).toEqual([
    expect.objectContaining({
      id: "inv_1",
      total: 49900,
      currency: "INR",
      stripeStatus: "paid",
    }),
  ]);
});
it("checks ownership before requesting a signed Paddle invoice URL", async () => {
  const call = mockApi({ data: { subscription_id: "other" } });
  expect(await paddleInvoice("txn_1", async () => false)).toBeNull();
  expect(call.mock.calls).toHaveLength(1);
});
