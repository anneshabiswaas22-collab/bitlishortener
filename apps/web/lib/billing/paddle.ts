import { APP_DOMAIN } from "@dub/utils";
import { safeUrl } from "./catalog";
import { Gateway, Snapshot, providerRequest } from "./gateway";
type Transaction = {
  id: string;
  status: string;
  subscription_id: string | null;
  checkout: { url: string } | null;
  details: { totals: { grand_total: string } };
  currency_code: string;
  created_at: string;
};
type Subscription = {
  status: string;
  items: { price: { id: string } }[];
  current_billing_period: { starts_at: string; ends_at: string } | null;
  scheduled_change: { action: string } | null;
};
function api<T>(path: string, method?: string, body?: unknown) {
  const host =
    process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === "sandbox"
      ? "sandbox-api.paddle.com"
      : "api.paddle.com";
  return providerRequest<{ data: T }>(
    "https://" + host + "/" + path,
    "Bearer " + process.env.PADDLE_API_KEY,
    method,
    body,
  ).then((r) => r.data);
}
const transaction = (id: string) => "transactions/" + encodeURIComponent(id);
const subscription = (id: string) => "subscriptions/" + encodeURIComponent(id);

export async function paddleInvoice(
  id: string,
  owns: (subscriptionId: string) => Promise<boolean>,
) {
  const tx = await api<Transaction>(transaction(id));
  if (!tx.subscription_id || !(await owns(tx.subscription_id))) return null;
  return safeUrl(
    (await api<{ url: string }>(transaction(id) + "/invoice")).url,
  );
}

export const paddleGateway: Gateway = {
  async quote(id) {
    const price = await api<{
      unit_price: { amount: string; currency_code: string };
      billing_cycle: { interval: string; frequency: number };
      status: string;
    }>("prices/" + encodeURIComponent(id));
    if (price.status !== "active" || !price.billing_cycle)
      throw new Error("Invalid subscription price");
    return {
      amount: Number(price.unit_price.amount),
      currency: price.unit_price.currency_code,
      interval: price.billing_cycle.interval,
      count: price.billing_cycle.frequency,
    };
  },
  async checkout({ reference, price }) {
    const tx = await api<Transaction>("transactions", "POST", {
      items: [{ price_id: price, quantity: 1 }],
      collection_mode: "automatic",
      custom_data: { bitli_contract: reference },
      checkout: { url: APP_DOMAIN + "/billing/paddle" },
    });
    if (!tx.checkout?.url) throw new Error("Paddle checkout URL missing");
    return { id: tx.id, url: tx.checkout.url };
  },
  async subscriptionForCheckout(id) {
    return (await api<Transaction>(transaction(id))).subscription_id;
  },
  async snapshot(id) {
    const s = await api<Subscription>(subscription(id));
    const states: Record<string, Snapshot["status"]> = {
      active: "active",
      trialing: "trialing",
      past_due: "past_due",
      paused: "paused",
      canceled: "ended",
    };
    if (!states[s.status])
      throw new Error("Unknown Paddle subscription status");
    const period = s.current_billing_period;
    return {
      status: states[s.status],
      price: s.items[0]?.price.id ?? "",
      start: period ? new Date(period.starts_at) : null,
      end: period ? new Date(period.ends_at) : null,
      cancelAtEnd: s.scheduled_change?.action === "cancel",
    };
  },
  async change(id, price) {
    await api(subscription(id), "PATCH", {
      items: [{ price_id: price, quantity: 1 }],
      proration_billing_mode: "prorated_immediately",
      on_payment_failure: "prevent_change",
    });
  },
  async cancel(id) {
    await api(subscription(id) + "/cancel", "POST", {
      effective_from: "next_billing_period",
    });
  },
  async abandon(id) {
    if ((await api<Transaction>(transaction(id))).status !== "canceled")
      await api(transaction(id), "PATCH", { status: "canceled" });
  },
  async invoices(id) {
    const tx: Transaction[] = [];
    let cursor = "";
    do {
      const page = await api<Transaction[]>(
        "transactions?subscription_id=" +
          encodeURIComponent(id) +
          "&per_page=30&order_by=id%5BDESC%5D" +
          (cursor ? "&after=" + encodeURIComponent(cursor) : ""),
      );
      tx.push(...page);
      const next = page.length === 30 ? page[page.length - 1].id : "";
      if (next && cursor === next)
        throw new Error("Paddle invoice cursor did not advance");
      cursor = next;
    } while (cursor);
    return tx
      .filter((t) => t.subscription_id === id)
      .map((t) => ({
        id: t.id,
        total: Number(t.details.totals.grand_total),
        currency: t.currency_code,
        createdAt: new Date(t.created_at),
        stripeStatus: ["paid", "completed"].includes(t.status)
          ? "paid"
          : t.status === "canceled"
            ? "void"
            : t.status === "draft"
              ? "draft"
              : "open",
        pdfUrl: null,
        description: "Paddle subscription",
      }));
  },
};
