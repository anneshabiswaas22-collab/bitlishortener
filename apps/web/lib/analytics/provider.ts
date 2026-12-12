import type * as z from "zod/v4";

export type AnalyticsSource =
  | "dub_click_events"
  | "dub_lead_events"
  | "dub_sale_events"
  | "dub_links_metadata"
  | "dub_api_logs"
  | "dub_webhook_events";

export type AnalyticsQuery =
  | "v4_count"
  | "v4_timeseries"
  | "v4_group_by"
  | "v4_group_by_link_metadata"
  | "v4_events"
  | "v4_usage"
  | "get_click_event"
  | "get_lead_event"
  | "v2_customer_events"
  | "get_webhook_events"
  | "get_api_log_by_id"
  | "get_api_logs"
  | "get_api_logs_count"
  | "get_api_logs_timeseries";

// Both stores validate inputs and result rows using the same endpoint schemas.
export interface AnalyticsProvider {
  readonly name: "tinybird" | "postgres";
  buildPipe<P extends z.ZodType, R extends z.ZodType>(spec: {
    pipe: AnalyticsQuery;
    parameters: P;
    data: R;
  }): (input: z.input<P>) => Promise<{ data: z.output<R>[] }>;
  buildIngestEndpoint<E extends z.ZodType>(spec: {
    datasource: AnalyticsSource;
    event: E;
    wait?: boolean;
  }): (input: z.input<E> | z.input<E>[]) => Promise<{
    successful_rows: number;
    quarantined_rows: number;
  }>;
  deleteCustomerEvents(customerId: string): Promise<void>;
}
