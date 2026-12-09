import { getSmartAppTarget } from "@/lib/links/smart-app";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import useWorkspace from "@/lib/swr/use-workspace";
import { Switch, TooltipContent } from "@dub/ui";
import { useId } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import type { LinkFormData } from "./link-builder-provider";

export function SmartAppOpenToggle() {
  const id = useId();
  const { plan, slug } = useWorkspace();
  const { control, setValue } = useFormContext<LinkFormData>();
  const [url, enabled] = useWatch({ control, name: ["url", "smartAppOpen"] });
  const target = getSmartAppTarget(url);
  if (!target && !enabled) return null;

  const locked = !enabled && !getPlanCapabilities(plan).canUseSmartAppOpen;
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={id} className="text-sm">
        <span className="block font-medium text-neutral-700">
          Smart App Open
        </span>
        <span className="text-neutral-500">
          {target
            ? `Open ${target.name} on mobile with a web fallback.`
            : "Choose a supported destination or turn this off."}
        </span>
      </label>
      <Switch
        id={id}
        checked={!!enabled}
        fn={(checked: boolean) =>
          setValue("smartAppOpen", checked, { shouldDirty: true })
        }
        disabledTooltip={
          locked ? (
            <TooltipContent
              title="Smart App Open is available on Pro and above."
              cta="Upgrade to Pro"
              href={`/${slug}/upgrade`}
            />
          ) : undefined
        }
      />
    </div>
  );
}
