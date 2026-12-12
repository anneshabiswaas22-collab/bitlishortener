import type { eventsFilterTB } from "@/lib/zod/schemas/analytics";
import type { usageQuerySchema } from "@/lib/zod/schemas/usage";
import type { z } from "zod/v4";
import type { AnalyticsQuery } from "../provider";
import { aggregate } from "./aggregate";
import { Query } from "./database";
import {
  AnalyticsParams,
  customerCondition,
  eventSource,
  region,
} from "./filters";
import { logs } from "./logs";
import { timeline, timestamp } from "./time";

type EventsParams = z.output<typeof eventsFilterTB>;
type UsageParams = z.output<typeof usageQuerySchema> & {
  workspaceId: string;
  granularity?: string;
  start: string;
  end: string;
};

const eventColumns = `SELECT e.payload - 'campaign' AS payload, e.kind AS event,
  ${timestamp} AS timestamp, ${region} AS region_processed,
  split_part(e.payload->>'referer_url', '?', 1) AS referer_url_processed,
  (e.payload->>'amount')::float8 AS "saleAmount"`;

async function events(q: Query, source: string) {
  const rows = await q.rows(`${eventColumns} ${source}`);
  return rows.map(({ payload, ...columns }) => ({ ...payload, ...columns }));
}

function usage(p: UsageParams) {
  const q = new Query();
  const links = p.resource === "links";
  const time = links ? "l.created_at" : "e.occurred_at";
  const source = links
    ? "analytics.links l"
    : "analytics.events e LEFT JOIN analytics.links l USING (workspace_id, link_id)";
  const domain = links
    ? "l.domain"
    : "COALESCE(NULLIF(e.payload->>'domain', ''), l.domain)";
  const group = p.groupBy === "folder_id" ? "l.folder_id" : domain;
  const { bucket, series, date } = timeline(q, {
    ...p,
    granularity: p.granularity === "month" ? "month" : "day",
  });
  return q.rows(`WITH totals AS (
      SELECT ${bucket(time)} AS tick, count(*)::float8 AS value
        ${p.groupBy ? `, ${group} AS label` : ""}
      FROM ${source} WHERE workspace_id = ${q.bind(p.workspaceId)}
        AND ${time} >= ${q.bind(p.start)} AND ${time} < ${q.bind(p.end)}
        ${p.folderId ? `AND l.folder_id = ${q.bind(p.folderId)}` : ""}
        ${p.domain ? `AND ${domain} = ${q.bind(p.domain)}` : ""}
      GROUP BY tick ${p.groupBy ? ", label" : ""}
    )
    SELECT ${date} AS date, COALESCE(value,0) AS value
      ${p.groupBy ? `, COALESCE(label,'') AS ${p.groupBy === "domain" ? "domain" : "folder_id"}` : ""}
    FROM ${series} LEFT JOIN totals USING (tick) ORDER BY tick`);
}

// The provider parses each input with its pipe's Zod schema before dispatch.
export function queryAnalytics(pipe: AnalyticsQuery, input: unknown) {
  const q = new Query();
  switch (pipe) {
    case "v4_count":
    case "v4_timeseries":
    case "v4_group_by":
    case "v4_group_by_link_metadata":
      return aggregate(input as AnalyticsParams);
    case "v4_usage":
      return usage(input as UsageParams);
    case "v4_events": {
      const p = input as EventsParams;
      const order = p.order === "asc" ? "ASC" : "DESC";
      return events(
        q,
        `${eventSource(q, p)} ORDER BY e.occurred_at ${order}, e.event_id
        LIMIT ${q.bind(p.limit)} OFFSET ${q.bind(p.offset)}`,
      );
    }
    case "get_click_event": {
      const { clickId } = input as { clickId: string };
      return events(
        q,
        `FROM analytics.events e WHERE e.kind = 'click' AND e.event_id = ${q.bind(clickId)}`,
      );
    }
    case "get_lead_event": {
      const { customerId, eventName } = input as {
        customerId: string;
        eventName?: string;
      };
      return events(
        q,
        `FROM analytics.events e WHERE e.kind = 'lead' AND e.customer_id = ${q.bind(customerId)}
        ${eventName ? `AND e.payload->>'event_name' = ${q.bind(eventName)}` : ""}
        ORDER BY occurred_at DESC LIMIT 1`,
      );
    }
    case "v2_customer_events": {
      const p = input as {
        customerId: string;
        linkIds?: string[];
        limit?: number;
      };
      return events(
        q,
        `FROM analytics.events e WHERE ${customerCondition(q.bind(p.customerId))}
        ${p.linkIds ? `AND e.link_id = ANY(${q.bind(p.linkIds)}::text[])` : ""}
        ORDER BY occurred_at DESC, e.kind DESC LIMIT ${q.bind(p.limit ?? 100)}`,
      );
    }
    case "get_webhook_events":
    case "get_api_logs":
    case "get_api_logs_count":
    case "get_api_logs_timeseries":
    case "get_api_log_by_id":
      return logs(pipe, input as Parameters<typeof logs>[1]);
    default:
      throw new Error("Unsupported analytics query");
  }
}
