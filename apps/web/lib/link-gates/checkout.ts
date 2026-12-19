import type { LinkUnlock } from "@prisma/client";
import { createHmac } from "node:crypto";
import * as z from "zod/v4";
import { gateAccount } from "./accounts";
import { CHECKOUT_TTL, equalSignature } from "./tokens";

const stripeBase = "https://api.stripe.com/v1/checkout/sessions";
const razorpayBase = "https://api.razorpay.com/v1/payment_links";

async function request(
  url: string,
  authorization: string,
  body?: URLSearchParams | Record<string, unknown>,
  idempotencyKey?: string,
) {
  const stripe = body instanceof URLSearchParams;
  const result = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: authorization,
      ...(body && {
        "Content-Type": stripe
          ? "application/x-www-form-urlencoded"
          : "application/json",
      }),
      ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
    },
    body: body ? (stripe ? body : JSON.stringify(body)) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw new Error("Payment service unavailable");
  return result.json();
}

const checkoutSchema = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_]+$/)
    .max(191),
  url: z.url({ protocol: /^https$/ }),
});
const basic = (account: { keyId: string; keySecret: string }) =>
  "Basic " +
  Buffer.from(`${account.keyId}:${account.keySecret}`).toString("base64");

export async function createCheckout(order: LinkUnlock, shortLink: URL) {
  const account = gateAccount(order.projectId);
  const expires = Math.floor(order.createdAt.getTime() / 1000) + CHECKOUT_TTL;
  const description =
    `One-time access to ${shortLink.hostname}${shortLink.pathname}`.slice(
      0,
      180,
    );
  if (order.provider === "stripe" && account.stripeSecretKey) {
    const success = new URL(shortLink);
    success.searchParams.set("__gate_checkout", order.id);
    const body = new URLSearchParams({
      mode: "payment",
      customer_email: order.email,
      client_reference_id: order.id,
      "payment_method_types[0]": "card",
      "line_items[0][price_data][product_data][name]": description,
      "line_items[0][price_data][currency]": order.currency!.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(order.amount),
      "line_items[0][quantity]": "1",
      success_url: success.href,
      cancel_url: shortLink.href,
      expires_at: String(expires),
    });
    return checkoutSchema.parse(
      await request(
        stripeBase,
        `Bearer ${account.stripeSecretKey}`,
        body,
        order.id,
      ),
    );
  }
  if (order.provider === "razorpay" && account.razorpay) {
    const data = await request(razorpayBase, basic(account.razorpay), {
      amount: order.amount,
      currency: order.currency,
      accept_partial: false,
      reference_id: order.id,
      description,
      customer: { email: order.email },
      notify: { email: false, sms: false },
      callback_url: shortLink.href,
      callback_method: "get",
      expire_by: expires,
    });
    return checkoutSchema.parse({ id: data.id, url: data.short_url });
  }
  throw new Error("Missing merchant account");
}

// Always load the checkout using our saved provider ID, never a caller-supplied session.
export async function verifyPayment(
  order: LinkUnlock,
  query: URLSearchParams,
): Promise<string | null> {
  const { checkoutId, provider, amount, currency } = order;
  if (!checkoutId || !amount || !currency) return null;
  const account = gateAccount(order.projectId);
  if (provider === "stripe" && account.stripeSecretKey) {
    const session = await request(
      `${stripeBase}/${encodeURIComponent(checkoutId)}`,
      `Bearer ${account.stripeSecretKey}`,
    );
    if (
      session.id !== checkoutId ||
      session.mode !== "payment" ||
      session.status !== "complete" ||
      session.payment_status !== "paid" ||
      session.client_reference_id !== order.id ||
      session.amount_total !== amount ||
      session.currency !== currency.toLowerCase() ||
      typeof session.payment_intent !== "string" ||
      !session.payment_intent.startsWith("pi_")
    )
      return null;
    return session.payment_intent;
  }
  if (provider === "razorpay" && account.razorpay) {
    const payment = query.get("razorpay_payment_id");
    if (
      !payment ||
      !/^pay_[a-zA-Z0-9]+$/.test(payment) ||
      query.get("razorpay_payment_link_reference_id") !== order.id ||
      query.get("razorpay_payment_link_id") !== checkoutId ||
      query.get("razorpay_payment_link_status") !== "paid"
    )
      return null;
    const expected = createHmac("sha256", account.razorpay.keySecret)
      .update([checkoutId, order.id, "paid", payment].join("|"))
      .digest("hex");
    if (!equalSignature(expected, query.get("razorpay_signature") || ""))
      return null;
    const link = await request(
      `${razorpayBase}/${encodeURIComponent(checkoutId)}`,
      basic(account.razorpay),
    );
    if (
      link.id !== checkoutId ||
      link.reference_id !== order.id ||
      link.status !== "paid" ||
      link.amount !== amount ||
      link.amount_paid !== amount ||
      link.currency !== currency
    )
      return null;
    return payment;
  }
  return null;
}
