import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import PaymentMethods from "./payment-methods";
import PlanUsage from "./plan-usage";
import { SubscriptionSettings } from "./subscription-settings";

export default function WorkspaceBilling() {
  return (
    <PageContent title="Billing">
      <PageWidthWrapper className="grid gap-8 pb-12">
        <SubscriptionSettings
          usage={<PlanUsage managed />}
          fallback={
            <>
              <PlanUsage />
              <PaymentMethods />
            </>
          }
        />
      </PageWidthWrapper>
    </PageContent>
  );
}
