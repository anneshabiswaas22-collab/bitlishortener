import { isZeroDecimalCurrency } from "@dub/utils";
import { redis } from "../upstash/redis";

type SaleAmount = {
  currency: string;
  amount: number;
};

function convertToUsd(
  sale: SaleAmount,
  fxRate: string | number | null | undefined,
) {
  const currencyCode = sale.currency.toUpperCase();
  const rate = Number(fxRate);
  if (!Number.isFinite(rate) || rate <= 0 || !/^[A-Z]{3}$/.test(currencyCode)) {
    return sale;
  }

  const fractionDigits = isZeroDecimalCurrency(currencyCode)
    ? 0
    : new Intl.NumberFormat("en", {
        style: "currency",
        currency: currencyCode,
      }).resolvedOptions().maximumFractionDigits ?? 2;

  return {
    currency: "usd",
    amount: Math.round((sale.amount / rate) * 10 ** (2 - fractionDigits)),
  };
}

export const convertCurrency = async (sale: SaleAmount) => {
  const fxRate = await redis.hget<string | number>(
    "fxRates:usd",
    sale.currency.toUpperCase(),
  );
  return convertToUsd(sale, fxRate);
};

export const convertCurrencyWithFxRates = ({
  currency,
  amount,
  fxRates,
}: SaleAmount & {
  fxRates: Record<string, string>;
}) => {
  return convertToUsd({ currency, amount }, fxRates[currency.toUpperCase()]);
};
