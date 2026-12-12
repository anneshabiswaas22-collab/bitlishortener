import { stripe } from "@/lib/stripe";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Provider } from "./catalog";
export type Notice = {
  eventId: string;
  externalId?: string;
  reference?: string;
  expiredCheckout?: string;
};

function verifyMac(
  secret: string | undefined,
  data: string,
  signatures: string[],
) {
  if (!secret) throw new Error("Missing webhook secret");
  const mac = createHmac("sha256", secret).update(data).digest();
  if (
    !signatures.some(
      (s) =>
        /^[\da-f]{64}$/i.test(s) && timingSafeEqual(mac, Buffer.from(s, "hex")),
    )
  )
    throw new Error("Invalid webhook signature");
}
export function notification(
  provider: Provider,
  raw: string,
  headers: Headers,
): Notice | null {
  if (provider === "stripe") {
    const secret = process.env.BILLING_STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new Error("Missing webhook secret");
    const event = stripe.webhooks.constructEvent(
      raw,
      headers.get("stripe-signature") || "",
      secret,
    );
    if (
      event.type === "checkout.session.expired" ||
      event.type === "checkout.session.completed"
    ) {
      const s = event.data.object;
      if (!s.metadata?.bitli_contract) return null;
      if (event.type === "checkout.session.expired")
        return {
          eventId: event.id,
          reference: s.metadata.bitli_contract,
          expiredCheckout: s.id,
        };
      return typeof s.subscription === "string"
        ? {
            eventId: event.id,
            reference: s.metadata.bitli_contract,
            externalId: s.subscription,
          }
        : null;
    }
    if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      const s = event.data.object;
      return s.metadata.bitli_contract
        ? {
            eventId: event.id,
            reference: s.metadata.bitli_contract,
            externalId: s.id,
          }
        : null;
    }
    return null;
  }
  if (provider === "razorpay") {
    verifyMac(process.env.RAZORPAY_WEBHOOK_SECRET, raw, [
      headers.get("x-razorpay-signature") || "",
    ]);
    const e = JSON.parse(raw),
      id = headers.get("x-razorpay-event-id");
    if (!id) throw new Error("Missing event ID");
    const s = e.payload?.subscription?.entity;
    return e.event?.startsWith("subscription.") && s?.id
      ? { eventId: id, externalId: s.id, reference: s.notes?.bitli_contract }
      : null;
  }
  const parts = (headers.get("paddle-signature") || "")
    .split(";")
    .map((x) => x.trim().split("="));
  const ts = parts.find(([k]) => k === "ts")?.[1] || "";
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300)
    throw new Error("Invalid webhook timestamp");
  verifyMac(
    process.env.PADDLE_WEBHOOK_SECRET,
    ts + ":" + raw,
    parts.filter(([k]) => k === "h1").map(([, v]) => v),
  );
  const e = JSON.parse(raw);
  if (!e.event_id || !e.data?.id) throw new Error("Invalid notification");
  if (e.event_type === "transaction.canceled")
    return {
      eventId: e.event_id,
      reference: e.data.custom_data?.bitli_contract,
      expiredCheckout: e.data.id,
    };
  if (e.event_type === "transaction.completed" && e.data.subscription_id)
    return {
      eventId: e.event_id,
      reference: e.data.custom_data?.bitli_contract,
      externalId: e.data.subscription_id,
    };
  return e.event_type?.startsWith("subscription.")
    ? {
        eventId: e.event_id,
        reference: e.data.custom_data?.bitli_contract,
        externalId: e.data.id,
      }
    : null;
}
