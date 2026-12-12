import { Query } from "./database";
import { AnalyticsParams, eventSource, fields, region } from "./filters";
import { timeline } from "./time";

// Match the v4 dashboard dimensions, including stripping query strings from
// referrer URLs but retaining them for the full destination breakdown.
const dimensions = {
  continents: fields.continent,
  countries: fields.country,
  regions: region,
  cities: fields.city,
  devices: fields.device,
  browsers: fields.browser,
  os: fields.os,
  triggers: fields.trigger,
  trigger: fields.trigger,
  referers: fields.referer,
  referer_urls: fields.refererUrl,
  event_names: fields.eventName,
  top_urls: "e.payload->>'url'",
  top_base_urls: fields.url,
  top_links: "e.link_id",
  top_folders: "l.folder_id",
  top_domains: "l.domain",
  top_link_tags: "t.tag_id",
  utm_sources: fields.utm_source,
  utm_mediums: fields.utm_medium,
  utm_campaigns: fields.utm_campaign,
  utm_terms: fields.utm_term,
  utm_contents: fields.utm_content,
};

const measures = `
  (count(*) FILTER (WHERE e.kind = 'click'))::float8 AS clicks,
  (count(*) FILTER (WHERE e.kind = 'lead'))::float8 AS leads,
  (count(*) FILTER (WHERE e.kind = 'sale'))::float8 AS sales,
  COALESCE(sum((e.payload->>'amount')::bigint) FILTER (WHERE e.kind = 'sale'), 0)::float8 AS "saleAmount"`;

export function aggregate(p: AnalyticsParams) {
  const q = new Query();
  const source = eventSource(q, p);
  if (p.groupBy === "count") {
    return q.rows(`SELECT 'count' AS "groupByField", ${measures} ${source}`);
  }
  if (p.groupBy === "timeseries") {
    const { bucket, series, date } = timeline(q, p);
    return q.rows(`
      WITH totals AS (
        SELECT ${bucket("e.occurred_at")} AS tick, ${measures} ${source} GROUP BY 1
      )
      SELECT ${date} AS "groupByField",
        COALESCE(clicks, 0) AS clicks, COALESCE(leads, 0) AS leads,
        COALESCE(sales, 0) AS sales, COALESCE("saleAmount", 0) AS "saleAmount"
      FROM ${series} LEFT JOIN totals USING (tick) ORDER BY tick`);
  }
  const dimension = dimensions[p.groupBy];
  const location =
    p.groupBy === "cities"
      ? `, ${fields.country} AS country, ${region} AS region`
      : p.groupBy === "regions"
        ? `, ${fields.country} AS country`
        : "";
  const groups =
    p.groupBy === "cities" ? "1,2,3" : p.groupBy === "regions" ? "1,2" : "1";
  // Tinybird's composite breakdown starts from the click groups.
  const composite = p.eventType === "composite";
  const sortByRevenue =
    p.eventType === "sales" ||
    (composite &&
      ["top_domains", "top_folders", "top_link_tags"].includes(p.groupBy));
  const order = sortByRevenue
    ? '"saleAmount"'
    : p.eventType === "leads"
      ? "leads"
      : "clicks";
  return q.rows(`SELECT ${dimension} AS "groupByField" ${location}, ${measures}
    ${source} AND (${dimension}) NOT IN ('', 'Unknown')
    GROUP BY ${groups}
    ${composite ? "HAVING count(*) FILTER (WHERE e.kind = 'click') > 0" : ""}
    ORDER BY ${order} DESC, 1 ASC LIMIT 5000`);
}
