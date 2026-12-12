import { DubApiError } from "@/lib/api/errors";
import type { Period } from "./catalog";

export type Snapshot = {
  status: "pending" | "active" | "trialing" | "past_due" | "paused" | "ended";
  price: string;
  start: Date | null;
  end: Date | null;
  cancelAtEnd: boolean;
};
export type Receipt = {
  id: string;
  total: number;
  currency: string;
  createdAt: Date;
  stripeStatus: "open" | "paid" | "draft" | "void" | "uncollectible";
  pdfUrl: string | null;
  description: string;
};
export type Gateway = {
  quote(price: string): Promise<{
    amount: number;
    currency: string;
    interval: string;
    count: number;
  }>;
  checkout(input: {
    reference: string;
    price: string;
    period: Period;
    email: string;
    returnUrl: string;
  }): Promise<{ id: string; url: string }>;
  subscriptionForCheckout(id: string): Promise<string | null>;
  snapshot(id: string): Promise<Snapshot>;
  change(id: string, price: string): Promise<void>;
  cancel(id: string): Promise<void>;
  abandon(id: string): Promise<void>;
  invoices(id: string): Promise<Receipt[]>;
};

export async function providerRequest<T>(
  url: string,
  auth: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { Authorization: auth, "Content-Type": "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    throw new DubApiError({
      code:
        res.status === 400 || res.status === 422
          ? "unprocessable_entity"
          : "internal_server_error",
      message:
        "The billing provider could not complete this request. Check the subscription and try again.",
    });
  }
  return res.json();
}
export const fromSeconds = (s: number | null | undefined) =>
  s ? new Date(s * 1000) : null;
