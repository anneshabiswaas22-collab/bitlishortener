"use client";
import type { Period, Provider, Tier } from "@/lib/billing/catalog";
import useWorkspace from "@/lib/swr/use-workspace";
import { currencyFormatter, fetcher } from "@dub/utils";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import useSWR from "swr";

type Choice = { provider: Provider; plan: Tier; period: Period };
type Summary = {
  enabled: boolean;
  canManage: boolean;
  choices: Choice[];
  tiers: { plan: string; seats: number; links: number }[];
  plan: string;
  period: string | null;
  status: string | null;
  endsAt: string | null;
  cancelAtEnd: boolean;
  current: {
    provider: Provider;
    status: string;
    resume: string | null;
    retry: boolean;
    pendingPlan?: Tier | null;
  } | null;
};
const names = {
  stripe: "Stripe",
  razorpay: "Razorpay · India",
  paddle: "Paddle · global",
};
const label = (s: string) => s[0].toUpperCase() + s.slice(1);
const field = "block w-full rounded-md border border-neutral-300 bg-white p-2";
const button =
  "rounded-md bg-neutral-900 px-4 py-2 text-white disabled:opacity-50";

export function SubscriptionSettings({
  fallback,
  usage,
}: {
  fallback: ReactNode;
  usage?: ReactNode;
}) {
  const workspace = useWorkspace();
  const { slug } = workspace;
  const legacy =
    !workspace.billingProvider &&
    (workspace.stripeId || (workspace.plan && workspace.plan !== "free"));
  const path =
    slug && !legacy
      ? "/api/workspaces/" + encodeURIComponent(slug) + "/billing/subscription"
      : null;
  const { data, error, mutate } = useSWR<Summary>(path, fetcher, {
    onSuccess(next) {
      if (
        workspace.plan &&
        (workspace.plan !== next.plan ||
          workspace.planPeriod !== next.period ||
          workspace.billingStatus !== next.status)
      ) {
        void workspace.mutate();
      }
    },
    refreshInterval: (data) =>
      data?.current && ["creating", "pending"].includes(data.current.status)
        ? 5000
        : 0,
  });
  const [provider, setProvider] = useState<Provider>();
  const [plan, setPlan] = useState<Tier>();
  const [period, setPeriod] = useState<Period>();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const current = data?.current;
  const gateway =
    (current && !current.retry ? current.provider : provider) ??
    data?.choices[0]?.provider;
  const choices = data?.choices.filter((o) => o.provider === gateway) ?? [];
  const preferred = plan ?? data?.plan;
  const tier =
    choices.find((o) => o.plan === preferred)?.plan ?? choices[0]?.plan;
  const intervals = choices.filter((o) => o.plan === tier).map((o) => o.period);
  const interval =
    intervals.find((v) => v === (period ?? data?.period)) ?? intervals[0];
  const query =
    gateway && tier && interval
      ? new URLSearchParams({
          quote: gateway,
          plan: tier,
          period: interval,
        }).toString()
      : null;
  const { data: quote, error: quoteError } = useSWR<{
    amount: number;
    currency: string;
  }>(
    data?.enabled && data.canManage && path && query
      ? path + "?" + query
      : null,
    fetcher,
  );
  const price = quote
    ? currencyFormatter(quote.amount, { currency: quote.currency })
    : null;
  async function submit(action: "change" | "checkout" | "cancel" | "abandon") {
    if (!path || busy) return;
    if (
      action === "cancel" &&
      !window.confirm(
        "Cancel at the end of the current billing period and return to Free?",
      )
    )
      return;
    if (
      action === "change" &&
      !window.confirm(
        "Change to " +
          tier +
          " at " +
          price +
          " billed " +
          interval +
          "? " +
          (gateway === "razorpay"
            ? "The change takes effect next cycle."
            : "The provider may charge a prorated amount now."),
      )
    )
      return;
    setMessage("");
    setBusy(true);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          provider: gateway,
          plan: tier,
          period: interval,
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message || "The billing request failed.");
      if (result.url) {
        window.location.assign(result.url);
        return;
      }
      await mutate();
      setMessage(
        action === "change" && gateway === "razorpay"
          ? "Plan change requested for the next billing cycle."
          : "Subscription updated.",
      );
    } catch (err) {
      setMessage(
        err instanceof Error
          ? err.message
          : "Could not reach the payment provider.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (legacy) return <>{fallback}</>;
  if (error)
    return (
      <p role="alert">
        Billing could not be loaded.{" "}
        <button className="underline" onClick={() => mutate()}>
          Try again
        </button>
      </p>
    );
  if (!data) return <p role="status">Loading billing…</p>;
  if (!data.enabled) return <>{fallback}</>;
  const pending =
    current &&
    ["creating", "pending"].includes(current.status) &&
    !current.retry;
  const limits = data.tiers.find((t) => t.plan === tier);
  return (
    <>
      <section className="max-w-3xl space-y-5 rounded-xl border border-neutral-200 bg-white p-6">
        <div>
          <h2 className="text-xl font-semibold">Subscription</h2>
          <p>
            {label(data.plan)}
            {data.period ? " · " + label(data.period) : ""}
            {current ? " · " + names[current.provider] : ""}
          </p>
          {current?.pendingPlan && (
            <p className="text-sm">
              Next billing cycle · {label(current.pendingPlan)}
            </p>
          )}
          {data.status && (
            <p className="text-sm text-neutral-600">
              {label(data.status.replaceAll("_", " "))}
              {data.endsAt
                ? " · " +
                  (data.cancelAtEnd ? "Ends " : "Period ends ") +
                  new Date(data.endsAt).toLocaleDateString()
                : ""}
            </p>
          )}
        </div>
        {data.canManage &&
          (pending ? (
            <div className="flex flex-wrap gap-3">
              {current.resume ? (
                <>
                  <a className={button} href={current.resume}>
                    Resume checkout
                  </a>
                  <button disabled={busy} onClick={() => submit("abandon")}>
                    Discard checkout
                  </button>
                </>
              ) : (
                <span>Preparing checkout…</span>
              )}
            </div>
          ) : (
            <>
              {choices.length > 0 && (
                <>
                  <div className="grid gap-3 text-sm sm:grid-cols-3">
                    <label>
                      Payment provider
                      <select
                        className={field}
                        disabled={!!current && !current.retry}
                        value={gateway}
                        onChange={(e) =>
                          setProvider(e.target.value as Provider)
                        }
                      >
                        {[...new Set(data.choices.map((o) => o.provider))].map(
                          (p) => (
                            <option key={p} value={p}>
                              {names[p]}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <label>
                      Plan
                      <select
                        className={field}
                        value={tier}
                        onChange={(e) => setPlan(e.target.value as Tier)}
                      >
                        {[...new Set(choices.map((o) => o.plan))].map((p) => (
                          <option key={p} value={p}>
                            {label(p)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Billing interval
                      <select
                        className={field}
                        value={interval}
                        onChange={(e) => setPeriod(e.target.value as Period)}
                      >
                        {intervals.map((p) => (
                          <option key={p} value={p}>
                            {label(p)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {limits && (
                    <p className="text-sm">
                      {limits.seats} seats · {limits.links.toLocaleString()} new
                      links per month
                      {price ? " · " + price + " billed " + interval : ""}
                    </p>
                  )}
                  {quoteError && (
                    <p role="alert">
                      The provider could not verify this price.
                    </p>
                  )}
                  <button
                    className={button}
                    disabled={
                      busy ||
                      !price ||
                      (current &&
                        !current.retry &&
                        data.plan === tier &&
                        data.period === interval) ||
                      data.cancelAtEnd
                    }
                    onClick={() =>
                      submit(current && !current.retry ? "change" : "checkout")
                    }
                  >
                    {current && !current.retry
                      ? "Change plan"
                      : "Continue to checkout"}
                  </button>
                </>
              )}
              {current && !current.retry && !data.cancelAtEnd && (
                <button
                  className="ml-4 underline"
                  disabled={busy}
                  onClick={() => submit("cancel")}
                >
                  Downgrade to Free
                </button>
              )}
            </>
          ))}
        <div>
          <Link
            className="text-sm underline"
            href={`/${slug}/settings/billing/invoices`}
          >
            Invoice history
          </Link>
        </div>
        {message && <p role="status">{message}</p>}
      </section>
      {usage}
    </>
  );
}
