import {
  convertCurrency,
  convertCurrencyWithFxRates,
} from "@/lib/analytics/convert-currency";
import { redis } from "@/lib/upstash/redis";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/upstash/redis", () => ({ redis: { hget: vi.fn() } }));

describe("converting sale amounts to USD cents", () => {
  beforeEach(() => vi.mocked(redis.hget).mockReset());

  it.each([
    ["eur", 1250, "0.8", 1563],
    ["jpy", 1580, "160", 988],
    ["kwd", 1250, "0.25", 500],
  ] as const)(
    "converts %s minor units",
    async (currency, amount, rate, usd) => {
      const currencyCode = currency.toUpperCase();
      vi.mocked(redis.hget).mockResolvedValueOnce(Number(rate));

      const expected = { currency: "usd", amount: usd };
      expect(
        convertCurrencyWithFxRates({
          currency,
          amount,
          fxRates: { [currencyCode]: rate },
        }),
      ).toEqual(expected);
      await expect(convertCurrency({ currency, amount })).resolves.toEqual(
        expected,
      );
      expect(redis.hget).toHaveBeenLastCalledWith("fxRates:usd", currencyCode);
    },
  );

  it.each(["0", "-1", "NaN", "Infinity", undefined])(
    "preserves the original amount when the rate is %s",
    async (rate) => {
      vi.mocked(redis.hget).mockResolvedValueOnce(rate);
      const sale = { currency: "eur", amount: 1250 };

      expect(
        convertCurrencyWithFxRates({
          ...sale,
          fxRates: rate === undefined ? {} : { EUR: rate },
        }),
      ).toEqual(sale);
      await expect(convertCurrency(sale)).resolves.toEqual(sale);
    },
  );
});
