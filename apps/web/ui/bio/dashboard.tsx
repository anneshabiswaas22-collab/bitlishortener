"use client";

import {
  bioSchema,
  type DomainOption,
  type PageSummary,
  type SavedPage,
} from "@/lib/bio/schema";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import useWorkspace from "@/lib/swr/use-workspace";
import { fetcher } from "@dub/utils";
import { ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import { BioAnalytics } from "./analytics";
import { BioEditor, makeDraft, type Draft } from "./editor";

const button =
  "rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium shadow-sm hover:bg-neutral-50 disabled:opacity-50";
const primary =
  "rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-neutral-700 disabled:opacity-50";

export function BioDashboard() {
  const { id, slug, role, plan, loading, error } = useWorkspace();
  if (error) return <p role="alert">Couldn’t load this workspace.</p>;
  if (loading || !id || !slug) return <p>Loading workspace…</p>;
  if (!getPlanCapabilities(plan).canPublishBioPages)
    return (
      <section className="mx-auto my-12 max-w-md rounded-2xl border bg-white p-8 text-center shadow-sm">
        <h2 className="text-xl font-semibold">Your links, on your domain</h2>
        <p className="mb-6 mt-3 text-sm leading-6 text-neutral-600">
          Publish a page at yourdomain.com/@handle, collect email signups and
          see which links get clicked. Available on Pro and higher plans.
        </p>
        <Link className={primary} href={`/${slug}/settings/billing/upgrade`}>
          Explore plans
        </Link>
      </section>
    );
  return (
    <WorkspacePages
      key={id}
      id={id}
      slug={slug}
      canEdit={role === "owner" || role === "member"}
    />
  );
}

type Index = { pages: PageSummary[]; domains: DomainOption[] };
const editorOptions = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
};

function WorkspacePages({
  id,
  slug,
  canEdit,
}: {
  id: string;
  slug: string;
  canEdit: boolean;
}) {
  const query = `?workspaceId=${encodeURIComponent(id)}`;
  const endpoint = (pageId: string) => `/api/bio-pages/${pageId}${query}`;
  const indexUrl = `/api/bio-pages${query}`;
  const { mutate } = useSWRConfig();
  const {
    data: index,
    error,
    mutate: reloadIndex,
  } = useSWR<Index>(indexUrl, fetcher, editorOptions);
  const [selected, setSelected] = useState<string>();
  const [changes, setChanges] = useState<{
    draft: Draft;
    version?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [analytics, setAnalytics] = useState(!canEdit);
  const pageId = selected ?? index?.pages[0]?.id;
  const {
    data: saved,
    error: pageError,
    mutate: refresh,
  } = useSWR<SavedPage>(
    pageId ? endpoint(pageId) : null,
    fetcher,
    editorOptions,
  );

  if (error || pageError)
    return (
      <div role="alert" className="py-6">
        Couldn’t load bio pages.{" "}
        <button
          className="underline"
          onClick={() => {
            setSelected(undefined);
            reloadIndex();
            refresh();
          }}
        >
          Try again
        </button>
      </div>
    );
  if (!index || (pageId && !saved))
    return <p className="py-6">Loading bio pages…</p>;
  if (!canEdit && !saved)
    return <p className="py-6">Your workspace has no bio pages yet.</p>;

  const { domains, pages } = index;
  const draft = changes?.draft ?? makeDraft(saved, domains);
  const domain = domains.find((d) => d.id === saved?.domainId);
  const publicUrl =
    saved?.published && domain && `https://${domain.slug}/@${saved.handle}`;
  const choose = (value: string) => {
    if (changes && !window.confirm("Discard unsaved changes?")) return;
    setSelected(value);
    setChanges(null);
    setAnalytics(!canEdit);
  };

  async function save(published: boolean) {
    const input = bioSchema.safeParse({
      ...draft,
      published,
      blocks: draft.blocks.map(({ key, ...block }) => block),
    });
    if (!input.success) {
      toast.error(input.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      const result = await fetcher<SavedPage>(
        saved ? endpoint(saved.id) : indexUrl,
        {
          method: saved ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...input.data,
            version: changes?.version ?? saved?.version,
          }),
        },
      );
      await mutate(endpoint(result.id), result, { revalidate: false });
      await reloadIndex(
        {
          domains,
          pages: [result, ...pages.filter((page) => page.id !== result.id)],
        },
        { revalidate: false },
      );
      setSelected(result.id);
      setChanges(null);
      toast.success(published ? "Page published" : "Draft saved");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Couldn’t save this page.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (
      !saved ||
      !window.confirm(
        `Delete @${saved.handle} and all its signups and analytics? This cannot be undone.`,
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch(
        `${endpoint(saved.id)}&version=${saved.version}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error();
      await reloadIndex(
        { domains, pages: pages.filter((page) => page.id !== saved.id) },
        { revalidate: false },
      );
      setSelected(undefined);
      setChanges(null);
      toast.success("Page deleted");
    } catch {
      toast.error("Couldn’t delete this page. Reload and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select
            disabled={busy}
            className="max-w-full rounded-lg border-neutral-300 py-2 text-sm font-medium"
            aria-label="Bio page"
            value={pageId || ""}
            onChange={(e) => choose(e.target.value)}
          >
            {!saved && <option value="">New page</option>}
            {pages.map((page) => (
              <option key={page.id} value={page.id}>
                {domains.find((d) => d.id === page.domainId)?.slug}/@
                {page.handle} · {page.name}
              </option>
            ))}
          </select>
          {canEdit && saved && (
            <button
              className={`${button} flex items-center gap-1`}
              disabled={busy}
              onClick={() => choose("")}
            >
              <Plus size={14} />
              New page
            </button>
          )}
        </div>
        {canEdit && saved && (
          <div className="flex gap-1 rounded-lg bg-neutral-100 p-1 text-sm font-medium">
            {["Editor", "Analytics"].map((name, i) => (
              <button
                key={name}
                className="rounded-md px-3 py-1.5 aria-pressed:bg-white aria-pressed:shadow-sm"
                aria-pressed={analytics === !!i}
                onClick={() => setAnalytics(!!i)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
      {publicUrl && (
        <a
          href={publicUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex w-fit items-center gap-1 break-all text-sm text-green-700 hover:underline"
        >
          {publicUrl}
          <ArrowUpRight size={14} />
        </a>
      )}
      {saved?.published && !domain && (
        <p role="alert" className="text-sm text-amber-700">
          This page is offline. Select a verified domain to publish it again.
        </p>
      )}
      {analytics && saved ? (
        <BioAnalytics
          key={saved.id}
          page={saved}
          refresh={() => refresh()}
          leadsUrl={canEdit ? endpoint(`${saved.id}/leads`) : undefined}
        />
      ) : (
        <fieldset disabled={busy} className="min-w-0">
          <BioEditor
            draft={draft}
            domains={domains}
            slug={slug}
            onChange={(draft) =>
              setChanges({ draft, version: changes?.version ?? saved?.version })
            }
          />
          <div className="sticky bottom-0 z-20 mt-6 flex flex-wrap items-center justify-end gap-2 border-t bg-white/95 py-4 backdrop-blur">
            {saved && (
              <button
                className="mr-auto px-2 py-2 text-sm font-medium text-red-600"
                onClick={remove}
              >
                Delete page
              </button>
            )}
            <button className={button} onClick={() => save(false)}>
              {saved?.published ? "Unpublish" : "Save draft"}
            </button>
            <button
              className={primary}
              disabled={!draft.domainId}
              onClick={() => save(true)}
            >
              {busy ? "Saving…" : publicUrl ? "Publish changes" : "Publish"}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
