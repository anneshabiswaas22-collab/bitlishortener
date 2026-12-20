import { formatDateTooltip } from "@/lib/analytics/format-date-tooltip";
import { getStartEndDates } from "@/lib/analytics/utils/get-start-end-dates";
import { describe, expect, it } from "vitest";

describe("getStartEndDates", () => {
  it("picks monthly periods for a one-year range", () => {
    const { startDate, endDate, granularity } = getStartEndDates({
      start: "2025-10-08",
      end: "2026-10-08",
      timezone: "UTC",
    });

    expect(granularity).toEqual("month");
    expect(new Date(startDate.getTime()).toISOString()).toEqual(
      "2025-10-08T00:00:00.000Z",
    );
    expect(new Date(endDate.getTime()).toISOString()).toEqual(
      "2026-10-08T23:59:59.999Z",
    );
  });

  it("swaps a reversed range before it picks the periods and the day boundaries", () => {
    const { startDate, endDate, granularity } = getStartEndDates({
      start: "2026-10-08",
      end: "2025-10-08",
      timezone: "UTC",
    });

    expect(granularity).toEqual("month");
    expect(new Date(startDate.getTime()).toISOString()).toEqual(
      "2025-10-08T00:00:00.000Z",
    );
    expect(new Date(endDate.getTime()).toISOString()).toEqual(
      "2026-10-08T23:59:59.999Z",
    );
  });

  it("picks hourly periods for a range of two days or less", () => {
    const { granularity } = getStartEndDates({
      start: "2026-10-07",
      end: "2026-10-08",
      timezone: "UTC",
    });

    expect(granularity).toEqual("hour");
  });

  it("picks daily periods for a range between three and 90 days", () => {
    const { granularity } = getStartEndDates({
      start: "2026-09-08",
      end: "2026-10-08",
      timezone: "UTC",
    });

    expect(granularity).toEqual("day");
  });

  it("labels hourly periods across a 25-hour local day", () => {
    const range = {
      start: "2026-10-31T04:00:00Z",
      end: "2026-11-02T05:00:00Z",
      timezone: "America/New_York",
    };

    expect(getStartEndDates(range).granularity).toBe("hour");
    expect(formatDateTooltip(new Date("2026-11-01T05:30:00Z"), range)).toBe(
      "1:30 AM",
    );
  });
});
