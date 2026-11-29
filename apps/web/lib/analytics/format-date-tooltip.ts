import { getStartEndDates } from "./utils/get-start-end-dates";

export const formatDateTooltip = (
  date: Date,
  {
    interval,
    start,
    end,
    dataAvailableFrom,
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  }: {
    interval?: string;
    start?: string | Date | null;
    end?: string | Date | null;
    dataAvailableFrom?: Date;
    timezone?: string;
  },
) => {
  let granularity =
    interval === "24h"
      ? "hour"
      : interval === "ytd" || interval === "1y" || interval === "all"
        ? "month"
        : "day";

  if (start || (interval === "all" && dataAvailableFrom)) {
    ({ granularity } = getStartEndDates({
      interval,
      start,
      end,
      dataAvailableFrom,
      timezone,
    }));
  }

  if (granularity === "hour") {
    return date.toLocaleTimeString("en-US", {
      timeZone: timezone,
      hour: "numeric",
      minute: "numeric",
    });
  }

  if (granularity === "month") {
    return date.toLocaleDateString("en-US", {
      timeZone: timezone,
      month: "short",
      year: "numeric",
    });
  }

  return date.toLocaleDateString("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
};
