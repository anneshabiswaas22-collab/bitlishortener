"use client";

import { getPlanCapabilities } from "@/lib/plan-capabilities";
import useWorkspace from "@/lib/swr/use-workspace";
import { fetcher } from "@dub/utils";
import { Download, LockKeyhole, Mail } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";

export function LinkUnlocks() {
  const { id, plan, isOwner, slug, loading } = useWorkspace();
  const { canGateLinks, canCreateWebhooks } = getPlanCapabilities(plan);
  const url = `/api/link-unlocks?workspaceId=${id}`;
  const { data, error } = useSWR<{
    leads: number;
    unlocks: number;
    signing: boolean;
    stripe: boolean;
    razorpay: boolean;
  }>(id && isOwner && canGateLinks ? url : null, fetcher);

  if (loading) return null;
  if (!canGateLinks)
    return (
      <p className="py-8 text-sm">
        Collect emails or sell access to a link on Pro or higher.{" "}
        <Link className="underline" href={`/${slug}/settings/billing`}>
          View plans
        </Link>
      </p>
    );
  if (!isOwner)
    return (
      <p className="py-8 text-sm">
        Only workspace owners can export visitor email addresses and payment
        records.
      </p>
    );
  if (error || !data)
    return (
      <p className="py-8 text-sm">
        {error
          ? "Unable to load unlocks. Try again later."
          : "Loading unlocks…"}
      </p>
    );

  return (
    <div className="max-w-4xl space-y-6 py-6">
      <p className="text-sm leading-6 text-neutral-600">
        Choose <strong>Access</strong> in the link editor to collect an email
        address or require a one-time payment. Exports include visitor emails.
        Share them only with authorized recipients.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(["leads", "unlocks"] as const).map((type) => {
          const leads = type === "leads";
          const Icon = leads ? Mail : LockKeyhole;
          return (
            <section
              key={type}
              className="flex flex-col rounded-xl border border-neutral-200 bg-white p-5"
            >
              <h2 className="flex items-center gap-2 font-medium">
                <Icon size={18} />
                {leads ? "Email leads" : "All unlocks"}
              </h2>
              <p className="my-3 text-3xl font-semibold tabular-nums">
                {data[type].toLocaleString()}
              </p>
              <p className="mb-6 grow text-sm text-neutral-600">
                {leads
                  ? "Each email counts once per link and gate configuration."
                  : "Email leads and confirmed payments. Pending checkouts are excluded."}
              </p>
              <a
                download
                href={`${url}&export=${type}`}
                className="flex w-fit items-center gap-2 rounded-lg bg-neutral-900 px-3 py-2 text-sm text-white hover:bg-neutral-700"
              >
                <Download size={15} />
                Download {type} CSV
              </a>
            </section>
          );
        })}
      </div>
      <div className="space-y-2 text-sm leading-6 text-neutral-600">
        {!data.signing ? (
          <p>
            Ask your administrator to configure LINK_GATE_SECRET to enable
            unlocks.
          </p>
        ) : (
          <p>
            {data.stripe || data.razorpay
              ? `You can accept payments with ${[data.stripe && "Stripe", data.razorpay && "Razorpay"].filter(Boolean).join(" and ")}.`
              : "Email gates are available. Ask your administrator to connect a payment account for this workspace."}
          </p>
        )}
        {canCreateWebhooks && (
          <p>
            Subscribe to <code>link.unlocked</code> in{" "}
            <Link className="underline" href={`/${slug}/settings/webhooks`}>
              webhook settings
            </Link>{" "}
            to receive new unlocks.
          </p>
        )}
      </div>
    </div>
  );
}
