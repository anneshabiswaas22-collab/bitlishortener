import type { Provider } from "@/lib/billing/catalog";
import { stripe } from "@/lib/stripe";
import { createHmac } from "node:crypto";
export const secret = "fixture-webhook-secret";
export const sign = (data: string) =>
  createHmac("sha256", secret).update(data).digest("hex");
export function envelope(
  provider: Provider,
  reference: string,
  id: string,
  eventId: string,
) {
  const sub = { id, metadata: { bitli_contract: reference } };
  if (provider === "stripe") {
    const body = JSON.stringify({
      id: eventId,
      type: "customer.subscription.updated",
      data: { object: sub },
    });
    return {
      body,
      headers: new Headers({
        "stripe-signature": stripe.webhooks.generateTestHeaderString({
          payload: body,
          secret,
        }),
      }),
    };
  }
  if (provider === "razorpay") {
    const body = JSON.stringify({
      event: "subscription.activated",
      payload: {
        subscription: { entity: { id, notes: { bitli_contract: reference } } },
      },
    });
    return {
      body,
      headers: new Headers({
        "x-razorpay-signature": sign(body),
        "x-razorpay-event-id": eventId,
      }),
    };
  }
  const ts = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    event_id: eventId,
    event_type: "subscription.updated",
    data: { id, custom_data: { bitli_contract: reference } },
  });
  return {
    body,
    headers: new Headers({
      "paddle-signature": "ts=" + ts + ";h1=" + sign(ts + ":" + body),
    }),
  };
}
