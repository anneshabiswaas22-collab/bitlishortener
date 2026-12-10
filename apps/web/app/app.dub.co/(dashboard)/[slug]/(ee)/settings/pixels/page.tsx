import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { PixelSettings } from "./pixel-settings";
export default function PixelsPage() {
  return (
    <PageContent title="Retargeting pixels">
      <PageWidthWrapper className="pb-20">
        <PixelSettings />
      </PageWidthWrapper>
    </PageContent>
  );
}
