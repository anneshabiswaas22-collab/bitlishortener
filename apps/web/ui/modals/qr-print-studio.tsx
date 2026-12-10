import {
  buildCampaignZip,
  CampaignRow,
  downloadPrintFile,
  MAX_CSV_BYTES,
  parseCampaignCsv,
} from "@/lib/qr/print-campaign";
import {
  defaultPrintDesign,
  PrintDesign,
  printDesignSchema,
  PrintFormat,
  renderPrintLabel,
} from "@/lib/qr/print-design";
import { useLocalStorage } from "@dub/ui";
import { useMemo, useState } from "react";

function save(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

async function readLogo(file: File) {
  if (
    !["image/png", "image/jpeg"].includes(file.type) ||
    file.size > 2 * 1024 * 1024
  )
    throw new Error("Choose a PNG or JPEG logo under 2 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(160 / bitmap.width, 160 / bitmap.height, 1);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not resize the logo.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}

const field =
  "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";
const primary =
  "rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-40";

export default function QRPrintStudio({
  workspaceId,
  shortLink,
  onBack,
}: {
  workspaceId: string;
  shortLink?: string;
  onBack: () => void;
}) {
  const [design, setDesign] = useLocalStorage<PrintDesign>(
    `qr-print-design-${workspaceId}`,
    defaultPrintDesign,
  );
  const [format, setFormat] = useState<PrintFormat>("pdf");
  const [rows, setRows] = useState<CampaignRow[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const checked = useMemo(() => printDesignSchema.safeParse(design), [design]);
  const preview = useMemo(() => {
    if (!checked.success || !shortLink) return null;
    try {
      return (
        "data:image/svg+xml," +
        encodeURIComponent(renderPrintLabel(shortLink, checked.data).svg)
      );
    } catch {
      return null;
    }
  }, [checked, shortLink]);
  function change(patch: Partial<PrintDesign>) {
    setDesign({ ...design, ...patch });
    setError("");
  }
  async function run(label: string, task: () => Promise<void>) {
    setError("");
    setBusy(label);
    try {
      await task();
    } catch (err) {
      setError(err.message || "Export failed.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section
      className="max-h-[85dvh] space-y-4 overflow-y-auto p-5"
      aria-label="QR print studio"
    >
      <header className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">QR print studio</h3>
        <button
          type="button"
          className="text-sm underline"
          disabled={!!busy}
          onClick={onBack}
        >
          Back to QR code
        </button>
      </header>
      {!shortLink && (
        <p className="text-sm">
          Save a short link to export its label, or upload a campaign CSV.
        </p>
      )}
      {shortLink && checked.success && !preview && (
        <p role="alert" className="text-sm">
          This short link is too long to fit in a print QR code.
        </p>
      )}
      {preview && (
        <div className="flex justify-center rounded-lg border bg-neutral-100 p-3">
          <img
            src={preview}
            className="h-40 w-auto shadow-sm"
            alt="Print label preview"
          />
        </div>
      )}
      <fieldset disabled={!!busy} className="space-y-3">
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label>
            CTA frame
            <select
              className={field}
              value={design.frame}
              onChange={(e) =>
                change({ frame: e.target.value as PrintDesign["frame"] })
              }
            >
              <option value="bottom">Below code</option>
              <option value="top">Above code</option>
              <option value="none">No frame</option>
            </select>
          </label>
          {design.frame !== "none" && (
            <label>
              Frame text
              <input
                className={field}
                value={design.caption}
                maxLength={32}
                onChange={(e) => change({ caption: e.target.value })}
              />
            </label>
          )}
          <label>
            Code color
            <input
              className={field + "h-9"}
              type="color"
              value={design.ink}
              onChange={(e) => change({ ink: e.target.value })}
            />
          </label>
          <div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!design.gradient}
                onChange={(e) =>
                  change({ gradient: e.target.checked ? "#3943a3" : undefined })
                }
              />
              Gradient
            </label>
            {design.gradient && (
              <input
                type="color"
                aria-label="Gradient end color"
                className={field + "h-9"}
                value={design.gradient}
                onChange={(e) => change({ gradient: e.target.value })}
              />
            )}
          </div>
          <label>
            Finder corners
            <select
              className={field}
              value={design.corners}
              onChange={(e) =>
                change({ corners: e.target.value as PrintDesign["corners"] })
              }
            >
              <option value="square">Square</option>
              <option value="rounded-square">Rounded</option>
              <option value="circle">Circle</option>
            </select>
          </label>
          <label>
            Finder center
            <select
              className={field}
              value={design.center}
              onChange={(e) =>
                change({ center: e.target.value as PrintDesign["center"] })
              }
            >
              <option value="square">Square</option>
              <option value="circle">Circle</option>
            </select>
          </label>
          <label>
            Dot style
            <select
              className={field}
              value={design.dots}
              onChange={(e) =>
                change({ dots: e.target.value as PrintDesign["dots"] })
              }
            >
              <option value="square">Square</option>
              <option value="rounded">Rounded</option>
              <option value="extra-rounded">Extra rounded</option>
            </select>
          </label>
          <label>
            Format
            <select
              className={field}
              value={format}
              onChange={(e) => setFormat(e.target.value as PrintFormat)}
            >
              <option value="pdf">Print PDF</option>
              <option value="png">300 DPI PNG</option>
              <option value="svg">Vector SVG</option>
            </select>
          </label>
        </div>
        <label className="block text-sm">
          Center logo
          <input
            type="file"
            className={field}
            accept="image/png,image/jpeg"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file)
                void run("Reading logo…", async () =>
                  change({ logo: await readLogo(file) }),
                );
            }}
          />
        </label>
        {design.logo && (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => change({ logo: undefined })}
          >
            Remove logo
          </button>
        )}
        <div>
          <button
            type="button"
            className={primary}
            disabled={!checked.success || !preview}
            onClick={() =>
              void run("Preparing label…", async () => {
                if (shortLink && checked.success)
                  save(
                    await downloadPrintFile(
                      workspaceId,
                      shortLink,
                      checked.data,
                      format,
                    ),
                    `qr-label.${format}`,
                  );
              })
            }
          >
            Download label
          </button>
          <p className="mt-1 text-xs text-neutral-600">
            4 inches wide at 300 DPI. The printed code follows the saved short
            link.
          </p>
        </div>
        <div className="space-y-2 border-t pt-3">
          <label className="block text-sm font-semibold">
            Campaign CSV
            <input
              className={field}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                setRows([]);
                if (file)
                  void run("Reading campaign…", async () => {
                    if (file.size > MAX_CSV_BYTES)
                      throw new Error("The CSV exceeds 128 KB.");
                    setRows(parseCampaignCsv(await file.text()));
                  });
              }}
            />
          </label>
          <p className="text-xs text-neutral-600">
            Up to 50 rows. Use <code>name,shortLink</code> for saved links or{" "}
            <code>name,url</code> to create campaign links in this workspace.
          </p>
          <button
            type="button"
            className={primary}
            disabled={!checked.success || !rows.length}
            onClick={() =>
              void run("Preparing ZIP…", async () => {
                if (checked.success)
                  save(
                    await buildCampaignZip(
                      rows,
                      workspaceId,
                      checked.data,
                      format,
                      (n) => setBusy(`Preparing label ${n} of ${rows.length}…`),
                    ),
                    "campaign-qr.zip",
                  );
              })
            }
          >
            {rows.some((r) => r.url)
              ? "Create campaign links and download ZIP"
              : "Download campaign ZIP"}
            {rows.length ? ` (${rows.length})` : ""}
          </button>
        </div>
      </fieldset>
      {busy && (
        <p role="status" className="text-sm">
          {busy}
        </p>
      )}
      {(!checked.success || error) && (
        <p role="alert" className="text-sm text-red-700">
          {error || (!checked.success && checked.error.issues[0].message)}
        </p>
      )}
    </section>
  );
}
