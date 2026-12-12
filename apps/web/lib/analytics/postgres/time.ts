import { Query } from "./database";

// The web app passes UTC timestamps without an offset. Postgres connections
// use UTC, including when the reporting day starts in a different time zone.
export function timeline(
  q: Query,
  params: {
    granularity?: string;
    timezone?: string;
    start: string;
    end: string;
  },
) {
  const zone = q.bind(params.timezone || "UTC");
  const unit = q.bind(params.granularity ?? "day");
  const bucket = (timestamp: string) =>
    `date_trunc(${unit}, ${timestamp}, ${zone})`;
  const start = bucket(q.bind(params.start) + "::timestamptz");
  const end = bucket(q.bind(params.end) + "::timestamptz");
  const step = `('1 ' || ${unit})::interval`;
  // PostgreSQL 16's zone-aware series follows DST transitions (23/25 hours).
  const series = `generate_series(${start}, ${end}, ${step}, ${zone}) AS ticks(tick)`;
  const format = (value: string) =>
    `to_char(${value} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.000"+0000"')`;
  return {
    bucket,
    series,
    date: format("tick"),
    dateEnd: format(`date_add(tick, ${step}, ${zone})`),
  };
}

export const timestamp =
  "to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS')";
