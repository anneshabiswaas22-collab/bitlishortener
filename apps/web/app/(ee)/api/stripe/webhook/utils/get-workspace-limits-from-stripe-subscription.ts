import { limitsForCycle } from "@/lib/plan-capabilities";
import type { PlanDetails } from "@dub/utils";
import type Stripe from "stripe";
import { getPlanPeriodFromStripeSubscription } from "./get-plan-period-from-stripe-subscription";

export function getWorkspaceLimitsFromStripeSubscription({
  planLimits,
  subscription,
}: {
  planLimits: PlanDetails["limits"];
  subscription: Stripe.Subscription;
}): PlanDetails["limits"] {
  return limitsForCycle(
    planLimits,
    getPlanPeriodFromStripeSubscription(subscription),
    subscription.status === "trialing",
  );
}
