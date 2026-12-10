import JSZip from "jszip";
import Papa from "papaparse";
import { PrintDesign, PrintFormat } from "./print-design";

export type CampaignRow = { name: string; shortLink?: string; url?: string };
export const MAX_ROWS = 50;
export const MAX_CSV_BYTES = 128 * 1024;

function webUrl(input: string) {
  const url = new URL(input);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Enter an HTTP(S) URL without credentials.");
  return url;
}

export function parseCampaignCsv(csv: string): CampaignRow[] {
  if (new Blob([csv]).size > MAX_CSV_BYTES)
    throw new Error("The CSV exceeds 128 KB.");
  const { data, errors } = Papa.parse(csv.replace(/^\uFEFF/, ""), {
    delimiter: ",",
    skipEmptyLines: "greedy",
  });
  if (errors.length || data.length < 2 || data.length > MAX_ROWS + 1)
    throw new Error("Use a valid CSV with 1–50 data rows.");
  const [header, ...rows] = data as string[][];
  const fields = header.map((value) => value.trim());
  if (
    new Set(fields).size !== fields.length ||
    !fields.some((key) => key === "url" || key === "shortLink")
  )
    throw new Error(
      "Include a url or shortLink column and use unique column names.",
    );
  return rows.map((row, index) => {
    try {
      if (row.length !== fields.length)
        throw new Error("Column count differs from the header.");
      const read = (field: string) => row[fields.indexOf(field)]?.trim() || "";
      const name = read("name") || `label-${index + 1}`;
      const url = read("url");
      const shortLink = read("shortLink");
      if (!!url === !!shortLink)
        throw new Error("Provide exactly one url or shortLink.");
      if (shortLink) {
        const parsed = webUrl(shortLink);
        if (parsed.search || parsed.hash || parsed.port)
          throw new Error(
            "Use a short link without parameters, a port or a fragment.",
          );
        decodeURIComponent(parsed.pathname);
        return { name, shortLink: parsed.href };
      }
      return { name, url: webUrl(url).href };
    } catch (error) {
      throw new Error(`Row ${index + 2}: ${error.message}`);
    }
  });
}

async function responseError(response: Response) {
  const body = await response.json().catch(() => null);
  return new Error(
    body?.error?.message || `Request failed (HTTP ${response.status}).`,
  );
}

async function resolveCampaignLink(row: CampaignRow, workspaceId: string) {
  if (row.shortLink) return row.shortLink;
  // The unique workspace external ID lets retries reuse completed rows after a partial export.
  const seed = new TextEncoder().encode(JSON.stringify([row.name, row.url]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", seed));
  const externalId =
    "qr-print-" +
    Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  const query = new URLSearchParams({
    workspaceId,
    externalId: "ext_" + externalId,
  });
  const lookup = () => fetch(`/api/links/info?${query}`);
  const existing = await lookup();
  if (existing.ok) return (await existing.json()).shortLink as string;
  if (existing.status !== 404) throw await responseError(existing);
  const created = await fetch(
    `/api/links?${new URLSearchParams({ workspaceId })}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: row.url, externalId }),
    },
  );
  if (created.ok) return (await created.json()).shortLink as string;
  if ([409, 422].includes(created.status)) {
    const concurrent = await lookup();
    if (concurrent.ok) return (await concurrent.json()).shortLink as string;
  }
  throw await responseError(created);
}

export async function downloadPrintFile(
  workspaceId: string,
  shortLink: string,
  design: PrintDesign,
  format: PrintFormat,
) {
  const url = webUrl(shortLink);
  const response = await fetch(
    `/api/qr/print?${new URLSearchParams({ workspaceId })}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        domain: url.hostname,
        key: decodeURIComponent(url.pathname.slice(1)) || "_root",
        design,
        format,
      }),
    },
  );
  if (!response.ok) throw await responseError(response);
  return response.blob();
}

export async function buildCampaignZip(
  rows: CampaignRow[],
  workspaceId: string,
  design: PrintDesign,
  format: PrintFormat,
  onProgress: (n: number) => void,
) {
  const zip = new JSZip();
  const manifest: { name: string; shortLink: string; file: string }[] = [];
  for (const [index, row] of rows.entries()) {
    onProgress(index + 1);
    try {
      const shortLink = await resolveCampaignLink(row, workspaceId);
      const blob = await downloadPrintFile(
        workspaceId,
        shortLink,
        design,
        format,
      );
      const safeName =
        row.name.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 64) || "label";
      const file = `${String(index + 1).padStart(3, "0")}-${safeName}.${format}`;
      zip.file(file, await blob.arrayBuffer());
      manifest.push({ name: row.name, shortLink, file });
    } catch (error) {
      throw new Error(
        `CSV row ${index + 2}: ${error.message} You can retry this CSV to reuse links already created.`,
      );
    }
  }
  zip.file("links.json", JSON.stringify(manifest, null, 2));
  return zip.generateAsync({ type: "blob" });
}
