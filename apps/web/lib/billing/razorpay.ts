import { safeUrl } from "./catalog";
import { Gateway, Snapshot, fromSeconds, providerRequest } from "./gateway";
type Subscription = {
  id: string;
  status: string;
  plan_id: string;
  current_start: number | null;
  current_end: number | null;
  short_url: string;
};
type Invoice = {
  id: string;
  subscription_id?: string;
  amount: number;
  currency: string;
  created_at: number;
  status: string;
  short_url: string | null;
};
function api<T>(path: string, method?: string, body?: unknown) {
  const auth = Buffer.from(
    process.env.RAZORPAY_KEY_ID + ":" + process.env.RAZORPAY_KEY_SECRET,
  ).toString("base64");
  return providerRequest<T>(
    "https://api.razorpay.com/v1/" + path,
    "Basic " + auth,
    method,
    body,
  );
}
const sub = (id: string) => "subscriptions/" + encodeURIComponent(id);
export const razorpayGateway: Gateway = {
  async quote(id) {
    const p = await api<{
      item: { amount: number; currency: string };
      period: string;
      interval: number;
    }>("plans/" + encodeURIComponent(id));
    return {
      amount: p.item.amount,
      currency: p.item.currency,
      interval:
        p.period === "monthly"
          ? "month"
          : p.period === "yearly"
            ? "year"
            : p.period,
      count: p.interval,
    };
  },
  async checkout({ reference, price, period }) {
    const s = await api<Subscription>("subscriptions", "POST", {
      plan_id: price,
      quantity: 1,
      total_count: period === "monthly" ? 120 : 10,
      customer_notify: 0,
      expire_by: Math.floor(Date.now() / 1000) + 86400,
      notes: { bitli_contract: reference },
    });
    return { id: s.id, url: s.short_url };
  },
  async subscriptionForCheckout(id) {
    return id;
  },
  async snapshot(id) {
    const s = await api<Subscription>(sub(id));
    const states: Record<string, Snapshot["status"]> = {
      created: "pending",
      authenticated: "pending",
      active: "active",
      pending: "past_due",
      halted: "past_due",
      paused: "paused",
      cancelled: "ended",
      completed: "ended",
      expired: "ended",
    };
    if (!states[s.status])
      throw new Error("Unknown Razorpay subscription status");
    return {
      status: states[s.status],
      price: s.plan_id,
      start: fromSeconds(s.current_start),
      end: fromSeconds(s.current_end),
      cancelAtEnd: false,
    };
  },
  async change(id, price) {
    await api(sub(id), "PATCH", {
      plan_id: price,
      schedule_change_at: "cycle_end",
    });
  },
  async cancel(id) {
    await api(sub(id) + "/cancel", "POST", { cancel_at_cycle_end: 1 });
  },
  async abandon(id) {
    await api(sub(id) + "/cancel", "POST", { cancel_at_cycle_end: 1 });
  },
  async invoices(id) {
    const items: Invoice[] = [];
    for (let skip = 0; ; skip += 100) {
      const page = await api<{ items: Invoice[] }>(
        "invoices?subscription_id=" +
          encodeURIComponent(id) +
          "&count=100&skip=" +
          skip,
      );
      items.push(...page.items);
      if (page.items.length < 100) break;
    }
    return items
      .filter((i) => !i.subscription_id || i.subscription_id === id)
      .map((i) => ({
        id: i.id,
        total: i.amount,
        currency: i.currency,
        createdAt: new Date(i.created_at * 1000),
        stripeStatus:
          i.status === "paid"
            ? "paid"
            : ["cancelled", "expired"].includes(i.status)
              ? "void"
              : "open",
        pdfUrl: safeUrl(i.short_url),
        description: "Razorpay subscription",
      }));
  },
};
