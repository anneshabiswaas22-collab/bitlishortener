import { stripe } from "@/lib/stripe";
import type Stripe from "stripe";
import { safeUrl } from "./catalog";
import { Gateway, Snapshot, fromSeconds } from "./gateway";

export const stripeGateway: Gateway = {
  async quote(id) {
    const p = await stripe.prices.retrieve(id);
    if (!p.active || p.unit_amount === null || !p.recurring)
      throw new Error("Invalid subscription price");
    return {
      amount: p.unit_amount,
      currency: p.currency,
      interval: p.recurring.interval,
      count: p.recurring.interval_count,
    };
  },
  async checkout({ reference, price, email, returnUrl }) {
    const metadata = { bitli_contract: reference };
    const s = await stripe.checkout.sessions.create(
      {
        mode: "subscription",
        customer_email: email,
        line_items: [{ price, quantity: 1 }],
        client_reference_id: reference,
        metadata,
        subscription_data: { metadata },
        success_url: returnUrl,
        cancel_url: returnUrl,
      },
      { idempotencyKey: reference },
    );
    if (!s.url) throw new Error("Stripe checkout URL missing");
    return { id: s.id, url: s.url };
  },
  async subscriptionForCheckout(id) {
    const s = await stripe.checkout.sessions.retrieve(id);
    return typeof s.subscription === "string"
      ? s.subscription
      : s.subscription?.id ?? null;
  },
  async snapshot(id) {
    const s = await stripe.subscriptions.retrieve(id);
    const item = s.items.data[0];
    const states: Record<typeof s.status, Snapshot["status"]> = {
      active: "active",
      trialing: "trialing",
      past_due: "past_due",
      unpaid: "past_due",
      paused: "paused",
      canceled: "ended",
      incomplete: "pending",
      incomplete_expired: "ended",
    };
    return {
      status: states[s.status],
      price: item?.price.id ?? "",
      start: fromSeconds(item?.current_period_start),
      end: fromSeconds(item?.current_period_end),
      cancelAtEnd: s.cancel_at_period_end || !!s.cancel_at,
    };
  },
  async change(id, price) {
    const s = await stripe.subscriptions.retrieve(id);
    await stripe.subscriptions.update(id, {
      items: [{ id: s.items.data[0].id, price, quantity: 1 }],
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
  },
  async cancel(id) {
    await stripe.subscriptions.update(id, { cancel_at_period_end: true });
  },
  async abandon(id) {
    const session = await stripe.checkout.sessions.retrieve(id);
    if (session.status !== "expired") await stripe.checkout.sessions.expire(id);
  },
  async invoices(id) {
    const list: Stripe.Invoice[] = [];
    for await (const invoice of stripe.invoices.list({
      subscription: id,
      limit: 100,
    }))
      list.push(invoice);
    return list.map((i) => ({
      id: i.id!,
      total: i.total,
      currency: i.currency,
      createdAt: new Date(i.created * 1000),
      stripeStatus: i.status ?? "draft",
      pdfUrl: safeUrl(i.invoice_pdf ?? i.hosted_invoice_url),
      description: "Stripe subscription",
    }));
  },
};
