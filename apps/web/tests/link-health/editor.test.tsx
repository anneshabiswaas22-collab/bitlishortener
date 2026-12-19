// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FormProvider, useForm, type UseFormReturn } from "react-hook-form";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildLinkBody } from "../../ui/links/link-builder/build-link-body";
import type { LinkFormData } from "../../ui/links/link-builder/link-builder-provider";
import { ExpirationModal } from "../../ui/modals/link-builder/expiration-modal";

const workspace = vi.hoisted(() => ({ plan: "pro" }));
vi.mock("@/lib/swr/use-workspace", () => ({ default: () => workspace }));
vi.mock("@/ui/shared/pro-badge-tooltip", () => ({
  ProBadgeTooltip: () => null,
}));
vi.mock(
  "@/ui/links/link-builder/use-link-builder-keyboard-shortcut",
  () => ({}),
);
vi.mock("@dub/ui/icons", () => ({ CircleHalfDottedClock: () => null }));
vi.mock("@dub/ui", () => ({
  Button: ({ text, type, onClick, disabled }) => (
    <button type={type} onClick={onClick} disabled={disabled}>
      {text}
    </button>
  ),
  InfoTooltip: () => null,
  Tooltip: () => null,
  SmartDateTimePicker: () => null,
  Modal: ({ children }) => <div>{children}</div>,
  useMediaQuery: () => ({ isMobile: false }),
}));

let root: Root, host: HTMLDivElement, form: UseFormReturn<LinkFormData>;
const close = vi.fn();
function Editor({ active = false }) {
  form = useForm<LinkFormData>({
    defaultValues: {
      tags: [],
      expiresAt: null,
      url: "https://shop.example.org/",
      healthStatus: "broken",
      lastStatusCode: 404,
      lastCheckedAt: new Date(),
      fallbackOnFailure: active,
      expiredUrl: active ? "https://backup.example.org" : null,
    },
  });
  return (
    <FormProvider {...form}>
      <ExpirationModal showExpirationModal setShowExpirationModal={close} />
    </FormProvider>
  );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  workspace.plan = "pro";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  close.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const toggle = () =>
  host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const save = () =>
  act(async () =>
    host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
  );

it("shows HTTP health, requires a fallback and saves it independently of an expiry date", async () => {
  await act(async () => root.render(<Editor />));
  expect(host.textContent).toContain("HTTP 404");
  await act(async () => toggle().click());
  await save();
  expect(close).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Enter a fallback URL",
  );
  await act(async () => {
    const field = host.querySelector<HTMLInputElement>('input[type="text"]')!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, "https://backup.example.org");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await save();
  expect(close).toHaveBeenCalledWith(false);
  const body = buildLinkBody({ data: form.getValues() });
  expect(body).toMatchObject({
    fallbackOnFailure: true,
    expiredUrl: "https://backup.example.org",
    expiresAt: null,
  });
  expect(body).not.toHaveProperty("healthStatus");
  expect(body).not.toHaveProperty("lastCheckedAt");
  expect(body).not.toHaveProperty("lastStatusCode");
});
it("disables paid fallback for free workspaces", async () => {
  workspace.plan = "free";
  await act(async () => root.render(<Editor />));
  expect(toggle().disabled).toBe(true);
  expect(host.textContent).toContain("Upgrade to Pro");
});
it("clears the saved fallback flag and URL together", async () => {
  await act(async () => root.render(<Editor active />));
  const clear = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent === "Clear settings",
  )!;
  await act(async () => clear.click());
  expect(form.getValues()).toMatchObject({
    fallbackOnFailure: false,
    expiredUrl: null,
    expiresAt: null,
  });
});
