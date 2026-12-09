import type { BusinessTemplateKind } from "@/lib/links/business-templates";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import useWorkspace from "@/lib/swr/use-workspace";
import { Popover } from "@dub/ui";
import { UTMTags } from "@dub/utils";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import type { LinkFormData } from "./link-builder-provider";

const presets = {
  whatsapp: {
    label: "WhatsApp",
    fields: [
      {
        name: "phone",
        label: "International phone number",
        placeholder: "+91 98765 43210",
        type: "tel",
        required: true,
      },
      {
        name: "message",
        label: "Pre-filled message (optional)",
        placeholder: "I'd like to book an appointment.",
        maxLength: 1000,
      },
    ],
  },
  upi: {
    label: "UPI payment",
    fields: [
      {
        name: "vpa",
        label: "UPI ID",
        placeholder: "shop@bank",
        required: true,
      },
      {
        name: "payee",
        label: "Payee name",
        placeholder: "Shop name",
        required: true,
        maxLength: 100,
      },
      {
        name: "amount",
        label: "Amount in INR (optional)",
        placeholder: "120.50",
        inputMode: "decimal",
      },
    ],
  },
  "google-review": {
    label: "Google Review",
    fields: [
      {
        name: "place",
        label: "Google Place ID or review link",
        placeholder: "ChIJ… or https://g.page/r/…/review",
        required: true,
      },
    ],
  },
} satisfies Record<
  BusinessTemplateKind,
  {
    label: string;
    fields: Array<
      {
        name: string;
        label: string;
      } & React.InputHTMLAttributes<HTMLInputElement>
    >;
  }
>;

const inputClass = "mt-1 block w-full rounded-md border-neutral-300 text-sm";

function TemplateForm({
  workspaceId,
  onApply,
}: {
  workspaceId: string;
  onApply: (url: string) => void;
}) {
  const [kind, setKind] = useState<BusinessTemplateKind>("whatsapp");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation(); // The popover belongs to the link form in the React tree.
    if (pending.current) return;
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/link-templates?workspaceId=${encodeURIComponent(workspaceId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
          signal: controller.signal,
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error?.message || "Could not apply the template.");
      if (!controller.signal.aborted) onApply(data.url);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(
          err instanceof Error ? err.message : "Could not apply the template.",
        );
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full space-y-3 p-4 text-sm sm:w-80">
      <fieldset disabled={loading} className="space-y-3">
        <label className="block">
          Business link template
          <select
            name="kind"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as BusinessTemplateKind);
              setError("");
            }}
            className={inputClass}
          >
            {Object.entries(presets).map(([value, preset]) => (
              <option key={value} value={value}>
                {preset.label}
              </option>
            ))}
          </select>
        </label>
        {presets[kind].fields.map(({ name, label, ...props }) => (
          <label key={name} className="block">
            {label}
            <input {...props} name={name} className={inputClass} />
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
      <button
        disabled={loading}
        type="submit"
        className="rounded-md bg-black px-3 py-2 font-medium text-white disabled:opacity-50"
      >
        {loading ? "Applying…" : "Use template"}
      </button>
    </form>
  );
}

export function BusinessTemplatesButton() {
  const { id, plan, slug } = useWorkspace();
  const [open, setOpen] = useState(false);
  const { setValue, clearErrors } = useFormContext<
    LinkFormData & { ref?: string | null }
  >();
  if (!id || !plan) return null;

  return (
    <Popover
      openPopover={open}
      setOpenPopover={setOpen}
      align="start"
      content={
        getPlanCapabilities(plan).canUseBusinessLinkTemplates ? (
          <TemplateForm
            workspaceId={id}
            onApply={(url) => {
              const params = new URL(url).searchParams;
              for (const tag of UTMTags) {
                setValue(tag, params.get(tag), { shouldDirty: true });
              }
              setValue("url", url, { shouldDirty: true, shouldValidate: true });
              clearErrors("url");
              setOpen(false);
            }}
          />
        ) : (
          <div className="max-w-xs space-y-2 p-4 text-sm">
            <p>
              WhatsApp, UPI and Google Review templates are available on Pro and
              above.
            </p>
            <Link href={`/${slug}/upgrade`} className="font-medium underline">
              Upgrade to Pro
            </Link>
          </div>
        )
      }
    >
      <button
        type="button"
        className="w-fit self-start rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50"
      >
        Business link templates
      </button>
    </Popover>
  );
}
