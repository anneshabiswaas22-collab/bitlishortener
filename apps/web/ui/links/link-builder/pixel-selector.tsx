import type { PixelList, PixelSelection } from "@/lib/pixels/config";
import { MAX_PIXEL_DELAY, providerNames } from "@/lib/pixels/config";
import useWorkspace from "@/lib/swr/use-workspace";
import { fetcher } from "@dub/utils";
import Link from "next/link";
import { useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import useSWR from "swr";
import { LinkFormData, useLinkBuilderContext } from "./link-builder-provider";

export function PixelSelector() {
  const { id, slug } = useWorkspace();
  const { props } = useLinkBuilderContext();
  const [open, setOpen] = useState(false);
  const { control, setValue } = useFormContext<LinkFormData>();
  const draft = useWatch({ control, name: "retargeting" });
  const query = new URLSearchParams({ workspaceId: id || "" });
  if (props?.id) query.set("linkId", props.id);
  const { data, error } = useSWR<PixelList>(
    open && id ? "/api/pixels?" + query : null,
    fetcher,
  );
  if (!id) return null;
  const selection = draft ?? data?.selection;
  const change = (next: PixelSelection) =>
    setValue("retargeting", next, { shouldDirty: true });
  return (
    <details
      className="rounded-lg border border-neutral-200 px-3 py-2 text-sm"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        Retargeting pixels
      </summary>
      {open && (
        <div className="mt-3 space-y-2">
          {error && <p role="alert">Could not load workspace pixels.</p>}
          {!data && !error && <p>Loading pixels…</p>}
          {data && selection && (
            <>
              {!data.limit && (
                <Link className="underline" href={`/${slug}/upgrade`}>
                  Upgrade to Pro to attach pixels
                </Link>
              )}
              {data.items.map((pixel, index) => {
                const checked = selection.pixelIds.includes(pixel.id);
                return (
                  <label key={pixel.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={
                        !checked &&
                        (index >= data.limit ||
                          selection.pixelIds.length >= data.limit)
                      }
                      onChange={() =>
                        change({
                          ...selection,
                          pixelIds: checked
                            ? selection.pixelIds.filter((v) => v !== pixel.id)
                            : [...selection.pixelIds, pixel.id],
                        })
                      }
                    />
                    {pixel.name}{" "}
                    <span className="text-neutral-500">
                      {providerNames[pixel.provider]}
                    </span>
                  </label>
                );
              })}
              {!!selection.pixelIds.length && (
                <label className="flex items-center gap-2">
                  Redirect delay (ms)
                  <input
                    className="w-24 rounded border p-1"
                    type="number"
                    min={0}
                    max={MAX_PIXEL_DELAY}
                    step="1"
                    required
                    value={selection.delayMs}
                    onChange={(e) =>
                      change({ ...selection, delayMs: Number(e.target.value) })
                    }
                  />
                </label>
              )}
              <Link
                className="inline-block underline"
                target="_blank"
                href={`/${slug}/settings/pixels`}
              >
                Manage workspace pixels
              </Link>
            </>
          )}
        </div>
      )}
    </details>
  );
}
