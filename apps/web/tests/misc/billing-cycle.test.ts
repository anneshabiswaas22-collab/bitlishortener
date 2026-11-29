import { getBillingPeriodBounds, getBillingStartDate } from "@dub/utils";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("monthly billing cycle", () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    {
      name: "starts the new cycle on the regular renewal day",
      day: 15,
      now: new Date(2026, 0, 15, 12),
      start: new Date(2026, 0, 15),
      end: new Date(2026, 1, 14),
    },
    {
      name: "ends the January cycle before February's clamped renewal",
      day: 31,
      now: new Date(2026, 1, 27, 12),
      start: new Date(2026, 0, 31),
      end: new Date(2026, 1, 27),
    },
    {
      name: "starts the new cycle on the last day of a short month",
      day: 31,
      now: new Date(2026, 1, 28, 12),
      start: new Date(2026, 1, 28),
      end: new Date(2026, 2, 30),
    },
    {
      name: "keeps the February start in March until the next renewal",
      day: 31,
      now: new Date(2024, 2, 1, 12),
      start: new Date(2024, 1, 29),
      end: new Date(2024, 2, 30),
    },
    {
      name: "spans December and January when renewal is later in January",
      day: 30,
      now: new Date(2026, 0, 1, 12),
      start: new Date(2025, 11, 30),
      end: new Date(2026, 0, 29),
    },
  ])("$name", ({ day, now, start, end }) => {
    vi.useFakeTimers();
    vi.setSystemTime(now);

    expect(getBillingPeriodBounds({ billingCycleStart: day })).toEqual({
      start,
      end,
      displayEnd: end,
    });
    expect(getBillingStartDate(day)).toEqual(start);
  });
});
