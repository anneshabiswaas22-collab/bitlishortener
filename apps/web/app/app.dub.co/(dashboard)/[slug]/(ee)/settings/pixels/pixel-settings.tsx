"use client";

import {
  PixelList,
  Provider,
  WorkspacePixel,
  providerNames,
  providerPatterns,
} from "@/lib/pixels/config";
import { mutatePrefix } from "@/lib/swr/mutate";
import useWorkspace from "@/lib/swr/use-workspace";
import { fetcher } from "@dub/utils";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

const field =
  "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2";
const examples: Record<Provider, string> = {
  META: "123456789012345",
  GOOGLE_ADS: "AW-123456789",
  TIKTOK: "C123456789ABCDEFGHIJ",
  LINKEDIN: "1234567",
};
export function PixelSettings() {
  const { id, slug } = useWorkspace();
  const { data, error } = useSWR<PixelList>(
    id ? "/api/pixels?workspaceId=" + encodeURIComponent(id) : null,
    fetcher,
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [provider, setProvider] = useState<Provider>("META");
  const [name, setName] = useState("");
  const [externalId, setExternalId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  function edit(pixel?: WorkspacePixel) {
    setEditing(pixel?.id ?? null);
    setProvider(pixel?.provider ?? "META");
    setName(pixel?.name ?? "");
    setExternalId(pixel?.externalId ?? "");
    setMessage("");
  }
  async function write(method: "POST" | "PATCH" | "DELETE", pixelId?: string) {
    if (!id) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(
        "/api/pixels" +
          (pixelId ? "/" + encodeURIComponent(pixelId) : "") +
          "?workspaceId=" +
          encodeURIComponent(id),
        {
          method,
          headers: { "Content-Type": "application/json" },
          ...(method !== "DELETE" && {
            body: JSON.stringify({ name, provider, externalId }),
          }),
        },
      );
      if (!response.ok)
        throw new Error(
          (await response.json()).error?.message || "Could not save pixel.",
        );
      edit();
      await mutatePrefix("/api/pixels");
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (error) return <p role="alert">Could not load workspace pixels.</p>;
  if (!data) return <p>Loading pixels…</p>;
  return (
    <div className="max-w-2xl space-y-5 text-sm">
      <p>
        {data.items.length} of {data.limit} workspace pixels in use. Select
        pixels in the link editor to record page views before redirecting.
      </p>
      {!data.limit && (
        <Link className="underline" href={`/${slug}/upgrade`}>
          Upgrade to Pro
        </Link>
      )}
      {data.items.length > 0 && (
        <ul className="divide-y rounded-lg border px-4">
          {data.items.map((p, index) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div>
                <strong>{p.name}</strong>
                {index >= data.limit && (
                  <span className="ml-2 text-neutral-600">
                    Inactive on this plan
                  </span>
                )}
                <p className="text-neutral-600">
                  {providerNames[p.provider]} · {p.externalId}
                </p>
              </div>
              {data.canManage && (
                <div className="flex gap-4">
                  {!!data.limit && (
                    <button
                      type="button"
                      disabled={busy}
                      className="underline"
                      onClick={() => edit(p)}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-red-700"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Remove ${p.name} from this workspace and all its links?`,
                        )
                      )
                        void write("DELETE", p.id);
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.canManage && !!data.limit && (
        <form
          className="space-y-3 rounded-lg border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void write(editing ? "PATCH" : "POST", editing ?? undefined);
          }}
        >
          <h2 className="text-base font-medium">
            {editing ? "Edit pixel" : "Add a pixel"}
          </h2>
          <label className="block">
            Name
            <input
              required
              maxLength={80}
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="block">
            Provider
            <select
              className={field}
              value={provider}
              onChange={(e) => setProvider(e.target.value as Provider)}
            >
              {Object.entries(providerNames).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Pixel or partner ID
            <input
              required
              className={field}
              maxLength={64}
              pattern={providerPatterns[provider].source}
              value={externalId}
              onChange={(e) =>
                setExternalId(e.target.value.trim().toUpperCase())
              }
              placeholder={examples[provider]}
            />
          </label>
          <button
            type="submit"
            className="rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-50"
            disabled={busy || (!editing && data.items.length >= data.limit)}
          >
            {editing ? "Save changes" : "Add pixel"}
          </button>
          {editing && (
            <button
              type="button"
              className="ml-3 underline"
              onClick={() => edit()}
            >
              Cancel
            </button>
          )}
        </form>
      )}
      {message && (
        <p role="alert" className="text-red-700">
          {message}
        </p>
      )}
    </div>
  );
}
