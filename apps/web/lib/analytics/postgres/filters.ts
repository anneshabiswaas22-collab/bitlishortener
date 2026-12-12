import type { analyticsFilterTB } from "@/lib/zod/schemas/analytics";
import type { z } from "zod/v4";
import type { AdvancedFilter } from "../filter-helpers";
import type { metadataQueryParser } from "../metadata-query-parser";
import { Query } from "./database";

export type AnalyticsParams = z.output<typeof analyticsFilterTB>;
type MetadataFilter = NonNullable<
  ReturnType<typeof metadataQueryParser>
>[number];

export const fields = {
  country: "e.payload->>'country'",
  city: "e.payload->>'city'",
  continent: "e.payload->>'continent'",
  device: "e.payload->>'device'",
  browser: "e.payload->>'browser'",
  os: "e.payload->>'os'",
  trigger: "e.payload->>'trigger'",
  referer: "e.payload->>'referer'",
  refererUrl: "split_part(e.payload->>'referer_url', '?', 1)",
  url: "split_part(e.payload->>'url', '?', 1)",
  eventName: "e.payload->>'event_name'",
  utm_source: "e.payload->'campaign'->>'utm_source'",
  utm_medium: "e.payload->'campaign'->>'utm_medium'",
  utm_campaign: "e.payload->'campaign'->>'utm_campaign'",
  utm_term: "e.payload->'campaign'->>'utm_term'",
  utm_content: "e.payload->'campaign'->>'utm_content'",
} as const;

export const region =
  "concat(e.payload->>'country', '-', e.payload->>'region')";

const comparisons = {
  equals: "=",
  notEquals: "<>",
  greaterThan: ">",
  lessThan: "<",
  greaterThanOrEqual: ">=",
  lessThanOrEqual: "<=",
};

function metadataCondition(q: Query, filter: MetadataFilter) {
  if (!filter.operand.startsWith("metadata.")) return "true";
  if (!Object.hasOwn(comparisons, filter.operator))
    throw new Error("Invalid comparison");
  const op = comparisons[filter.operator];
  const path = q.bind(filter.operand.slice(9).split("."));
  const value = q.bind(filter.value);
  const field = `(NULLIF(e.payload->>'metadata', '')::jsonb #>> ${path}::text[])`;
  if (op === "=" || op === "<>") {
    return `(e.kind = 'click' OR ${field} ${op} ${value})`;
  }
  const numeric = (expr: string) =>
    `CASE WHEN pg_input_is_valid(${expr}, 'numeric') THEN (${expr})::numeric END`;
  return `(e.kind = 'click' OR ${numeric(field)} ${op} ${numeric(value + "::text")})`;
}

export function customerCondition(id: string) {
  return `(e.customer_id = ${id} OR (e.kind = 'click' AND EXISTS (
    SELECT 1 FROM analytics.events lead
    WHERE lead.kind = 'lead' AND lead.customer_id = ${id}
      AND lead.workspace_id = e.workspace_id AND lead.click_id = e.click_id
  )))`;
}

export function eventSource(q: Query, p: AnalyticsParams) {
  // A public unclaimed short link must still be restricted to that exact ID.
  if (
    !p.workspaceId &&
    (p.linkId?.length !== 1 || p.linkIdOperator === "NOT IN")
  ) {
    throw new Error("Analytics requires a workspace or a single public link");
  }
  const where = [
    `e.workspace_id = ${q.bind(p.workspaceId ?? "")}`,
    `e.occurred_at BETWEEN ${q.bind(p.start)} AND ${q.bind(p.end)}`,
  ];
  const match = (field: string, values: string[], operator = "IN") =>
    `${operator === "NOT IN" ? "NOT " : ""}(${field} = ANY(${q.bind(values)}::text[]))`;
  if (p.eventType !== "composite")
    where.push(`e.kind = ${q.bind(p.eventType.slice(0, -1))}`);
  if (p.linkId) where.push(match("e.link_id", p.linkId, p.linkIdOperator));
  if (p.customerId) where.push(customerCondition(q.bind(p.customerId)));
  if (p.region) where.push(`e.payload->>'region' = ${q.bind(p.region)}`);
  if (p.saleType) {
    const first = `(SELECT min(s.occurred_at) FROM analytics.events s
      WHERE s.kind = 'sale' AND s.workspace_id = e.workspace_id AND s.link_id = e.link_id
        AND s.customer_id = e.customer_id)`;
    where.push(
      `(e.kind <> 'sale' OR e.occurred_at ${p.saleType === "new" ? "=" : ">"} ${first})`,
    );
  }

  const filters: (AdvancedFilter | MetadataFilter)[] = JSON.parse(
    p.filters || "[]",
  );
  for (const f of filters) {
    if ("operand" in f) {
      where.push(metadataCondition(q, f));
    } else {
      if (!Object.hasOwn(fields, f.field))
        throw new Error("Invalid analytics filter");
      const field = fields[f.field as keyof typeof fields];
      const condition = match(`COALESCE(${field}, '')`, f.values, f.operator);
      where.push(
        f.field === "eventName"
          ? `(e.kind = 'click' OR ${condition})`
          : condition,
      );
    }
  }

  let from = "analytics.events e";
  if (
    p.domain ||
    p.folderId ||
    p.tenantId ||
    p.tagId ||
    p.root !== undefined ||
    ["top_domains", "top_folders", "top_link_tags"].includes(p.groupBy)
  ) {
    from += " JOIN analytics.links l USING (workspace_id, link_id)";
    where.push("NOT l.deleted");
    if (p.domain) where.push(match("l.domain", p.domain, p.domainOperator));
    if (p.folderId)
      where.push(match("l.folder_id", p.folderId, p.folderIdOperator));
    if (p.tenantId)
      where.push(match("l.tenant_id", p.tenantId, p.tenantIdOperator));
    if (p.tagId)
      where.push(
        `${p.tagIdOperator === "NOT IN" ? "NOT " : ""}(l.tag_ids && ${q.bind(p.tagId)}::text[])`,
      );
    if (p.root !== undefined)
      where.push(p.root ? "l.key = '_root'" : "l.key <> '_root'");
    if (p.groupBy === "top_link_tags")
      from += " CROSS JOIN LATERAL unnest(l.tag_ids) AS t(tag_id)";
  }
  return `FROM ${from} WHERE ${where.join(" AND ")}`;
}
