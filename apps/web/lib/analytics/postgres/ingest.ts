import type { AnalyticsSource } from "../provider";
import { database } from "./database";

const eventKinds = {
  dub_click_events: "click",
  dub_lead_events: "lead",
  dub_sale_events: "sale",
} as const;

// Decode campaign parameters once, including '+' and percent-encoded values.
// Exclude all other URL parameters from the dimension map.
function campaign(url: string) {
  if (!url.includes("?")) return {};
  const params = new URLSearchParams(
    url.slice(url.indexOf("?") + 1).split("#")[0],
  );
  return Object.fromEntries(
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]
      .filter((key) => params.has(key))
      .map((key) => [key, params.get(key)!.replaceAll("\0", "")]),
  );
}

// Callers have already parsed the complete batch with the datasource's schema.
// Use a single statement per batch so partial writes cannot escape a failure.
export async function ingest(source: AnalyticsSource, rows: unknown[]) {
  if (!rows.length) return 0;
  const db = database();
  if (source === "dub_links_metadata") {
    await db.query(
      `INSERT INTO analytics.links
         (workspace_id, link_id, created_at, domain, key, folder_id, tenant_id, tag_ids, deleted)
       SELECT workspace_id, link_id, created_at, domain, key, folder_id, tenant_id, tag_ids, deleted = 1
       FROM jsonb_to_recordset($1::jsonb) AS link(
         workspace_id text, link_id text, created_at timestamptz, domain text,
         key text, folder_id text, tenant_id text, tag_ids text[], deleted int
       )
       ON CONFLICT (workspace_id, link_id) DO UPDATE SET
         domain = excluded.domain, key = excluded.key, folder_id = excluded.folder_id,
         tenant_id = excluded.tenant_id, tag_ids = excluded.tag_ids, deleted = excluded.deleted`,
      [JSON.stringify(rows)],
    );
    return rows.length;
  }
  if (source === "dub_api_logs" || source === "dub_webhook_events") {
    const api = source === "dub_api_logs";
    await db.query(
      `INSERT INTO analytics.logs (kind, scope_id, occurred_at, payload)
       SELECT $1, item->>$2::text, COALESCE((item->>'timestamp')::timestamptz, now()), item
       FROM jsonb_array_elements($3::jsonb) item`,
      [
        api ? "api" : "webhook",
        api ? "workspace_id" : "webhook_id",
        JSON.stringify(rows),
      ],
    );
    return rows.length;
  }

  const events = rows.map((row) => {
    const event = row as Record<string, unknown>;
    return {
      ...event,
      qr: Number(event.qr ?? 0),
      bot: Number(event.bot ?? 0),
      trigger: event.trigger || (event.qr ? "qr" : "link"),
      campaign: campaign(String(event.url)),
    };
  });
  const result = await db.query(
    `INSERT INTO analytics.events (workspace_id, link_id, kind, event_id, occurred_at, payload)
     SELECT item->>'workspace_id', item->>'link_id', $1,
            CASE WHEN $1 = 'click' THEN item->>'click_id' ELSE item->>'event_id' END,
            COALESCE((item->>'timestamp')::timestamptz, now()), item
     FROM jsonb_array_elements($2::jsonb) item
     ON CONFLICT (kind, event_id) DO NOTHING`,
    [eventKinds[source], JSON.stringify(events)],
  );
  return result.rowCount ?? 0;
}
