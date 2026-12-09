// @vitest-environment happy-dom
import { SmartAppOpenToggle } from "@/ui/links/link-builder/smart-app-open-toggle";
import { TooltipProvider } from "@dub/ui";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FormProvider, useForm } from "react-hook-form";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SmartAppOpenPage from "../../app/smart-app-open/page";

const { workspace } = vi.hoisted(() => ({
  workspace: { plan: "pro", slug: "test" },
}));
vi.mock("@/lib/swr/use-workspace", () => ({ default: () => workspace }));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  workspace.plan = "pro";
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Editor({ url, enabled = false }: { url: string; enabled?: boolean }) {
  const form = useForm({ defaultValues: { url, smartAppOpen: enabled } });
  return (
    <FormProvider {...form}>
      <TooltipProvider>
        <SmartAppOpenToggle />
      </TooltipProvider>
      <output>{String(form.watch("smartAppOpen"))}</output>
    </FormProvider>
  );
}

it("changes the saved form value from the supported link's labeled toggle", async () => {
  await act(async () =>
    root.render(<Editor url="https://www.instagram.com/creator/" />),
  );
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  expect(host.querySelector("label")?.htmlFor).toBe(toggle.id);
  expect(host.textContent).toContain("Instagram");
  await act(async () => toggle.click());
  expect(host.querySelector("output")?.value).toBe("true");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
});

it("disables the upgrade-only control on free workspaces", async () => {
  workspace.plan = "free";
  await act(async () =>
    root.render(<Editor url="https://www.instagram.com/creator/" />),
  );
  expect(
    host.querySelector<HTMLButtonElement>('[role="switch"]')?.disabled,
  ).toBe(true);
});

it("lets an editor clear an enabled setting after changing to an unsupported destination", async () => {
  await act(async () =>
    root.render(<Editor url="https://example.org" enabled />),
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="switch"]')!.click(),
  );
  expect(host.querySelector("output")?.value).toBe("false");
  expect(host.querySelector('[role="switch"]')).toBeNull();
});

it("renders the Android app anchor and a direct web alternative for the same product", async () => {
  const web = "https://www.amazon.in/dp/B012345678?tag=shop-21";
  const content = await SmartAppOpenPage({
    searchParams: Promise.resolve({ destination: web, device: "android" }),
  });
  await act(async () => root.render(content));
  const [appLink, webLink] = host.querySelectorAll("a");
  expect(appLink.getAttribute("href")).toContain(
    "package=in.amazon.mShop.android.shopping;",
  );
  expect(webLink.href).toBe(web);
  expect(webLink.textContent).toContain("Continue on the web");
});
