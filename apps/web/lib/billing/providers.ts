import type { Offer, Provider } from "./catalog";
import type { Gateway } from "./gateway";
import { paddleGateway } from "./paddle";
import { razorpayGateway } from "./razorpay";
import { stripeGateway } from "./stripe";
export const gateways: Record<Provider, Gateway> = {
  stripe: stripeGateway,
  razorpay: razorpayGateway,
  paddle: paddleGateway,
};

export async function quoteOffer(provider: Provider, offer: Offer) {
  const q = await gateways[provider].quote(offer.price);
  if (
    q.count !== 1 ||
    q.interval !== (offer.period === "monthly" ? "month" : "year") ||
    !Number.isSafeInteger(q.amount) ||
    q.amount < 0
  )
    throw new Error(
      "Configured price does not match the selected billing interval",
    );
  return { amount: q.amount, currency: q.currency };
}
