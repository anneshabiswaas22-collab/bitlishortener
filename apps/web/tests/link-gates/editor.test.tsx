// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FormProvider, useForm, type UseFormReturn } from "react-hook-form";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildLinkBody } from "../../ui/links/link-builder/build-link-body";
import type { LinkFormData } from "../../ui/links/link-builder/link-builder-provider";
import { LinkUnlocks } from "../../ui/links/link-unlocks";
import { PasswordModalInner } from "../../ui/modals/link-builder/password-modal";

const { workspace, accounts } = vi.hoisted(() => ({
  workspace: { slug: "studio", id: "ws_studio", isOwner: true, plan: "pro" },
  accounts: {
    signing: true,
    stripe: true,
    razorpay: true,
    leads: 2,
    unlocks: 4,
  },
}));
vi.mock("@/lib/swr/use-workspace", () => ({ default: () => workspace }));
vi.mock("swr", () => ({ default: () => ({ data: accounts }) }));
vi.mock("@dub/utils", () => ({ fetcher: vi.fn() }));
vi.mock("@/ui/shared/pro-badge-tooltip", () => ({
  ProBadgeTooltip: () => null,
}));
vi.mock(
  "@/ui/links/link-builder/use-link-builder-keyboard-shortcut",
  () => ({}),
);
vi.mock("@dub/ui/icons", () => ({ Eye: () => null, Shuffle: () => null }));
vi.mock("@dub/ui", () => ({
  Button: ({ text, type, disabled, onClick }) => (
    <button type={type} disabled={disabled} onClick={onClick}>
      {text}
    </button>
  ),
  ButtonTooltip: () => null,
}));
let root: Root, host: HTMLDivElement, form: UseFormReturn<LinkFormData>;
const close = vi.fn();
function Editor() {
  form = useForm<LinkFormData>({
    defaultValues: { password: "old", publicStats: true, tags: [] },
  });
  return (
    <FormProvider {...form}>
      <PasswordModalInner setShowPasswordModal={close} />
    </FormProvider>
  );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  workspace.plan = "pro";
  workspace.isOwner = true;
  accounts.stripe = true;
  accounts.razorpay = true;
  close.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function select(index: number, value: string) {
  await act(async () => {
    const field = host.querySelectorAll("select")[index];
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const save = () =>
  act(async () =>
    host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
  );
it("saves exact Razorpay prices and clears incompatible password and public stats", async () => {
  await act(async () => root.render(<Editor />));
  await select(0, "PAYWALL_GATE");
  await select(1, "razorpay");
  const currency = host.querySelectorAll("select")[2];
  expect(currency.value).toBe("INR");
  expect(currency.disabled).toBe(true);
  expect(
    host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled,
  ).toBe(true);
  const field = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, "25.05");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await save();
  expect(close).toHaveBeenCalledWith(false);
  expect(buildLinkBody({ data: form.getValues() })).toMatchObject({
    gateMode: "PAYWALL_GATE",
    gateAmount: 2505,
    gateCurrency: "INR",
    gateProvider: "razorpay",
    password: null,
    publicStats: false,
  });
  await select(0, "EMAIL_GATE");
  await save();
  expect(form.getValues()).toMatchObject({
    gateMode: "EMAIL_GATE",
    gateAmount: null,
    gateCurrency: null,
    gateProvider: null,
  });
  await select(0, "OPEN");
  await save();
  expect(form.getValues().gateMode).toBeNull();
});
it("does not let creators select gates on free workspaces", async () => {
  workspace.plan = "free";
  await act(async () => root.render(<Editor />));
  expect(host.querySelectorAll("option:disabled")).toHaveLength(2);
  expect(host.textContent).toContain("Upgrade to Pro");
});
it("blocks checkout without payment credentials while allowing email", async () => {
  accounts.stripe = false;
  accounts.razorpay = false;
  await act(async () => root.render(<Editor />));
  await select(0, "PAYWALL_GATE");
  expect(host.textContent).toContain("connect Stripe or Razorpay");
  await save();
  expect(close).not.toHaveBeenCalled();
  await select(0, "EMAIL_GATE");
  await save();
  expect(close).toHaveBeenCalled();
});
it("only shows downloads to the workspace owner", async () => {
  await act(async () => root.render(<LinkUnlocks />));
  expect(
    Array.from(host.querySelectorAll("a[download]"), (a) =>
      a.getAttribute("href"),
    ),
  ).toEqual([
    "/api/link-unlocks?workspaceId=ws_studio&export=leads",
    "/api/link-unlocks?workspaceId=ws_studio&export=unlocks",
  ]);
  workspace.isOwner = false;
  await act(async () => root.render(<LinkUnlocks />));
  expect(host.querySelector("a[download]")).toBeNull();
});
