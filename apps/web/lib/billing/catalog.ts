import { DubApiError } from "@/lib/api/errors";
import * as z from "zod/v4";

export const providers = ["stripe", "razorpay", "paddle"] as const;
export const paidTiers = ["pro", "business", "agency"] as const;
export const periods = ["monthly", "yearly"] as const;
export type Provider = (typeof providers)[number];
export type Tier = (typeof paidTiers)[number];
export type Period = (typeof periods)[number];
export type Offer = { plan: Tier; period: Period; price: string };
export const providerNames = {
  stripe: "Stripe",
  razorpay: "Razorpay",
  paddle: "Paddle",
};

const credentials: Record<Provider, string[]> = {
  stripe: ["STRIPE_SECRET_KEY", "BILLING_STRIPE_WEBHOOK_SECRET"],
  razorpay: [
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
  ],
  paddle: [
    "PADDLE_API_KEY",
    "PADDLE_WEBHOOK_SECRET",
    "NEXT_PUBLIC_PADDLE_CLIENT_TOKEN",
  ],
};

export function offers(provider: Provider): Offer[] {
  const catalog = z
    .record(z.string(), z.record(z.string(), z.string().min(1)))
    .parse(JSON.parse(process.env.BILLING_PRICES || "{}"));
  const rows = catalog[provider] || {};
  const result = paidTiers.flatMap((plan) =>
    periods.flatMap((period) => {
      const price = rows[plan + "_" + period];
      return price ? [{ plan, period, price }] : [];
    }),
  );
  if (
    new Set(result.map((r) => r.price)).size !== result.length ||
    Object.keys(rows).length !== result.length
  )
    throw new Error("Invalid billing catalog for " + provider);
  return result;
}
export function availableOffers(provider: Provider) {
  return credentials[provider].every((k) => process.env[k])
    ? offers(provider)
    : [];
}
export const hasManagedBilling = () =>
  providers.some((p) => availableOffers(p).length > 0);
export function billingConflict(message: string): never {
  throw new DubApiError({ code: "conflict", message });
}
export function safeUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
