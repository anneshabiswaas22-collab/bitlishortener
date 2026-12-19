import type { GateCurrency, GateProvider, LinkGateMode } from "@prisma/client";

export type GateSettings = {
  gateMode?: LinkGateMode | null;
  gateProvider?: GateProvider | null;
  gateAmount?: number | null;
  gateCurrency?: GateCurrency | null;
};

export function priceError({
  gateProvider,
  gateAmount,
  gateCurrency,
}: GateSettings) {
  if (!gateProvider || !gateCurrency)
    return "Choose a payment provider and currency.";
  if (gateProvider === "razorpay" && gateCurrency !== "INR")
    return "Choose INR for Razorpay.";
  if (
    !gateAmount ||
    !Number.isSafeInteger(gateAmount) ||
    gateAmount < 100 ||
    gateAmount > 99999999
  )
    return "Enter a price between 1.00 and 999,999.99.";
}

export function displayPrice(amount: number, currency: GateCurrency) {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
  }).format(amount / 100);
}

export function parseAmount(value: string) {
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value.trim())) return null;
  const [major, minor = ""] = value.trim().split(".");
  return Number(major) * 100 + Number(minor.padEnd(2, "0"));
}
