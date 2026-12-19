import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { LinkUnlocks } from "@/ui/links/link-unlocks";
import { Suspense } from "react";

export default function UnlocksPage() {
  return (
    <PageContent title="Link unlocks">
      <PageWidthWrapper>
        <Suspense>
          <LinkUnlocks />
        </Suspense>
      </PageWidthWrapper>
    </PageContent>
  );
}
