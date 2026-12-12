import type { AnalyticsProvider } from "@/lib/analytics/provider";
import { Tinybird } from "@chronark/zod-bird";
import { deleteCustomerRows } from "./delete-customer-rows";

export function createAnalyticsProvider(
  name = process.env.ANALYTICS_PROVIDER || "tinybird",
): AnalyticsProvider {
  if (name === "postgres") {
    return {
      name,
      buildPipe:
        ({ pipe, parameters, data }) =>
        async (input) => {
          const { queryAnalytics } = await import("../analytics/postgres");
          const rows = await queryAnalytics(pipe, parameters.parse(input));
          return { data: data.array().parse(rows) };
        },
      buildIngestEndpoint:
        ({ datasource, event }) =>
        async (input) => {
          const { ingest } = await import("../analytics/postgres/ingest");
          const rows = event
            .array()
            .parse(Array.isArray(input) ? input : [input]);
          const count = await ingest(datasource, rows);
          return { successful_rows: count, quarantined_rows: 0 };
        },
      async deleteCustomerEvents(customerId) {
        const { database } = await import("../analytics/postgres/database");
        await database().query(
          "DELETE FROM analytics.events WHERE customer_id = $1 AND kind IN ('lead', 'sale')",
          [customerId],
        );
      },
    };
  }

  if (name !== "tinybird")
    throw new Error("ANALYTICS_PROVIDER must be tinybird or postgres");
  const client = new Tinybird({
    token: process.env.TINYBIRD_API_KEY as string,
    baseUrl: process.env.TINYBIRD_API_URL || undefined,
  });
  return {
    name,
    buildPipe: client.buildPipe.bind(client),
    buildIngestEndpoint: client.buildIngestEndpoint.bind(client),
    deleteCustomerEvents: deleteCustomerRows,
  };
}

// Preserve the existing import for application code and integrations.
export const tb = createAnalyticsProvider();
