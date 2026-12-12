"use client";

import { hasDestination, type SavedPage } from "@/lib/bio/schema";
import { fetcher } from "@dub/utils";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";

type Leads = {
  leads: { id: string; email: string; blockLabel: string; createdAt: string }[];
  hasMore: boolean;
};

function Signups({ endpoint }: { endpoint: string }) {
  const [number, setNumber] = useState(1);
  const { data, error } = useSWR<Leads>(`${endpoint}&page=${number}`, fetcher);
  if (error) return <p role="alert">Couldn’t load signups.</p>;
  if (!data) return <p>Loading signups…</p>;
  return (
    <section>
      <h3 className="mb-3 font-semibold">Email signups</h3>
      <ul className="divide-y">
        {data.leads.map((lead) => (
          <li
            key={lead.id}
            className="flex flex-wrap justify-between gap-2 py-3 text-sm"
          >
            <span className="min-w-0 break-all font-medium">{lead.email}</span>
            <span className="min-w-0 break-words text-neutral-500">
              {lead.blockLabel} ·{" "}
              {new Date(lead.createdAt).toLocaleDateString()}
            </span>
          </li>
        ))}
      </ul>
      {(number > 1 || data.hasMore) && (
        <div className="mt-3 flex justify-between text-sm">
          <button
            disabled={number === 1}
            className="disabled:opacity-30"
            onClick={() => setNumber(number - 1)}
          >
            Previous
          </button>
          <button
            disabled={!data.hasMore}
            className="disabled:opacity-30"
            onClick={() => setNumber(number + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}

export function BioAnalytics({
  page,
  refresh,
  leadsUrl,
}: {
  page: SavedPage;
  refresh: () => void;
  leadsUrl?: string;
}) {
  const links = page.blocks.filter((block) => hasDestination(block.type));
  const clicks = links.reduce((total, block) => total + block.clicks, 0);
  const [show, setShow] = useState(false);
  return (
    <section className="space-y-6 rounded-2xl border bg-white p-5">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Page analytics</h2>
        <button
          onClick={refresh}
          className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm hover:bg-neutral-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {[
          ["Link clicks", clicks],
          ["Email signups", page._count.leads],
        ].map(([label, count]) => (
          <div className="rounded-xl bg-neutral-50 p-4" key={label}>
            <p className="text-xs font-medium text-neutral-600">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {count.toLocaleString()}
            </p>
          </div>
        ))}
      </div>
      <h3 className="text-sm font-semibold">
        Lifetime activity by current block
      </h3>
      {page.blocks
        .filter((b) => b.type !== "HEADER")
        .map((block) => {
          const signup = block.type === "LEAD";
          const total = signup ? page._count.leads : clicks;
          return (
            <div key={block.id}>
              <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 break-words">{block.title}</span>
                <span className="shrink-0 text-neutral-600">
                  {block.clicks.toLocaleString()} {signup ? "signup" : "click"}
                  {block.clicks === 1 ? "" : "s"}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-neutral-100">
                <div
                  className={`h-full rounded-full ${signup ? "bg-green-600" : "bg-violet-500"}`}
                  style={{
                    width: `${total ? (100 * block.clicks) / total : 0}%`,
                  }}
                />
              </div>
            </div>
          );
        })}
      {page._count.leads > 0 && leadsUrl && (
        <>
          <button
            className="text-sm font-medium underline"
            onClick={() => setShow(!show)}
          >
            {show ? "Hide" : "View"} signups
          </button>
          {show && <Signups endpoint={leadsUrl} />}
        </>
      )}
    </section>
  );
}
