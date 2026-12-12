import type {
  apiLogCountFilterSchemaTB,
  apiLogFilterSchemaTB,
  apiLogTimeseriesFilterSchemaTB,
} from "@/lib/api-logs/schemas";
import type { z } from "zod/v4";
import type { AnalyticsQuery } from "../provider";
import { Query } from "./database";
import { timeline, timestamp } from "./time";

type LogParams = Partial<
  z.output<typeof apiLogFilterSchemaTB> &
    z.output<typeof apiLogCountFilterSchemaTB> &
    z.output<typeof apiLogTimeseriesFilterSchemaTB>
> & { id?: string; webhookId?: string };

const status = "(payload->>'status_code')::int";
const dimensions = {
  method: "payload->>'method'",
  statusCode: status,
  routePattern: "payload->>'route_pattern'",
};

// API and webhook logs also use the analytics transport. Never forward request
// or delivery bodies to the hosted backend in a Postgres deployment.
export async function logs(pipe: AnalyticsQuery, p: LogParams) {
  const q = new Query();
  const webhook = pipe === "get_webhook_events";
  const where = [
    `kind = ${q.bind(webhook ? "webhook" : "api")}`,
    `scope_id = ${q.bind(webhook ? p.webhookId : p.workspaceId)}`,
  ];
  const filters = {
    ...dimensions,
    id: "payload->>'id'",
    tokenId: "payload->>'token_id'",
    requestId: "payload->>'id'",
    requestType: "payload->>'request_type'",
  };
  for (const [key, field] of Object.entries(filters)) {
    const value = p[key as keyof typeof filters];
    if (value != null) where.push(`${field} = ${q.bind(value)}`);
  }
  if (p.start) where.push(`occurred_at >= ${q.bind(p.start)}`);
  if (p.end) where.push(`occurred_at < ${q.bind(p.end)}`);
  const source = `FROM analytics.logs WHERE ${where.join(" AND ")}`;
  if (pipe === "get_api_logs_count") {
    const group = p.groupBy;
    if (!group) return q.rows(`SELECT count(*)::float8 AS count ${source}`);
    return q.rows(`SELECT ${dimensions[group]} AS "${group}", count(*)::float8 AS count
      ${source} GROUP BY 1 ORDER BY count DESC`);
  }
  if (pipe === "get_api_logs_timeseries") {
    if (!p.start || !p.end) throw new Error("API log range required");
    const { bucket, series, date, dateEnd } = timeline(q, {
      ...p,
      start: p.start,
      end: p.end,
    });
    return q.rows(`WITH counts AS (
      SELECT ${bucket("occurred_at")} AS tick,
        count(*) FILTER (WHERE ${status} BETWEEN 200 AND 299) AS ok,
        count(*) FILTER (WHERE ${status} BETWEEN 400 AND 499) AS client_error,
        count(*) FILTER (WHERE ${status} >= 500) AS server_error,
        count(*) FILTER (WHERE ${status} < 200 OR ${status} BETWEEN 300 AND 399) AS other
      ${source} GROUP BY 1)
      SELECT ${date} AS date, ${dateEnd} AS "dateEnd",
        COALESCE(ok,0)::float8 AS "status2xx", COALESCE(client_error,0)::float8 AS "status4xx",
        COALESCE(server_error,0)::float8 AS "status5xx", COALESCE(other,0)::float8 AS "statusOther"
      FROM ${series} LEFT JOIN counts USING (tick) ORDER BY tick`);
  }
  const rows = await q.rows(`SELECT payload, ${timestamp} AS timestamp ${source}
    ORDER BY occurred_at DESC LIMIT ${q.bind(p.limit ?? 100)} OFFSET ${q.bind(p.offset ?? 0)}`);
  return rows.map(({ payload, timestamp }) => ({ ...payload, timestamp }));
}
