import { BioDashboard } from "@/ui/bio/dashboard";
import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { Suspense } from "react";

export default function BioPages() {
  return (
    <PageContent title="Link in bio">
      <PageWidthWrapper>
        <Suspense>
          <BioDashboard />
        </Suspense>
      </PageWidthWrapper>
    </PageContent>
  );
}
