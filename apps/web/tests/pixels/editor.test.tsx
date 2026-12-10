// @vitest-environment happy-dom
import type { PixelList, PixelSelection } from "@/lib/pixels/config";
import { PixelSelector } from "@/ui/links/link-builder/pixel-selector";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FormProvider, useForm } from "react-hook-form";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PixelSettings } from "../../app/app.dub.co/(dashboard)/[slug]/(ee)/settings/pixels/pixel-settings";

const { useCatalog, invalidate } = vi.hoisted(() => ({
  useCatalog: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("swr", () => ({ default: useCatalog }));
vi.mock("@/lib/swr/mutate", () => ({ mutatePrefix: invalidate }));
vi.mock("@/lib/swr/use-workspace", () => ({
  default: () => ({ id: "ws1", slug: "acme" }),
}));
vi.mock("@/ui/links/link-builder/link-builder-provider", () => ({
  useLinkBuilderContext: () => ({ props: { id: "link1" } }),
}));

let host: HTMLElement;
let root: Root;
let catalog: PixelList;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  catalog = {
    canManage: true,
    limit: 3,
    items: [
      { id: "px1", name: "Shop", provider: "META", externalId: "123456" },
      {
        id: "px2",
        name: "Launch",
        provider: "GOOGLE_ADS",
        externalId: "AW-1234567",
      },
    ],
    selection: { pixelIds: ["px1"], delayMs: 250 },
  };
  useCatalog.mockImplementation((key) => ({ data: key ? catalog : undefined }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Editor() {
  const form = useForm<{ retargeting?: PixelSelection }>();
  return (
    <FormProvider {...form}>
      <PixelSelector />
      <output>{JSON.stringify(form.watch("retargeting"))}</output>
    </FormProvider>
  );
}
async function openEditor() {
  await act(async () => root.render(<Editor />));
  const details = host.querySelector("details")!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
}
it("preserves a saved selection until edited, then submits the checked accounts and saved delay", async () => {
  await openEditor();
  expect(
    useCatalog.mock.calls.some(
      ([key]) => key === "/api/pixels?workspaceId=ws1&linkId=link1",
    ),
  ).toBe(true);
  const [first, second] = host.querySelectorAll<HTMLInputElement>(
    "input[type=checkbox]",
  );
  expect(first.checked).toBe(true);
  expect(host.querySelector("output")!.textContent).toBe("");
  await act(async () => second.click());
  expect(JSON.parse(host.querySelector("output")!.textContent!)).toEqual({
    pixelIds: ["px1", "px2"],
    delayMs: 250,
  });
});
it("lets a downgraded workspace remove a saved pixel and prevents new selections", async () => {
  catalog.limit = 0;
  await openEditor();
  const [first, second] = host.querySelectorAll<HTMLInputElement>(
    "input[type=checkbox]",
  );
  expect(second.disabled).toBe(true);
  await act(async () => first.click());
  expect(
    JSON.parse(host.querySelector("output")!.textContent!).pixelIds,
  ).toEqual([]);
  expect(host.querySelector('a[href="/acme/upgrade"]')).toBeTruthy();
});
it("edits the selected workspace pixel from settings", async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  await act(async () => root.render(<PixelSettings />));
  const edit = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Edit",
  )!;
  await act(async () => edit.click());
  expect(host.querySelector<HTMLInputElement>("form input")!.value).toBe(
    "Shop",
  );
  await act(async () => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(send).toHaveBeenCalledWith(
    "/api/pixels/px1?workspaceId=ws1",
    expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({
        name: "Shop",
        provider: "META",
        externalId: "123456",
      }),
    }),
  );
  expect(invalidate).toHaveBeenCalled();
});
