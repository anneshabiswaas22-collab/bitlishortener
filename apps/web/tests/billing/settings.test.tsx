// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SubscriptionSettings } from "../../app/app.dub.co/(dashboard)/[slug]/(ee)/settings/billing/subscription-settings";

const { workspace, useData } = vi.hoisted(() => ({
  workspace: {
    slug: "studio",
    plan: "free",
    stripeId: null as string | null,
    billingProvider: null as string | null,
  },
  useData: vi.fn(),
}));
vi.mock("@/lib/swr/use-workspace", () => ({ default: () => workspace }));
vi.mock("swr", () => ({ default: useData }));
const initial = {
  enabled: true,
  canManage: true,
  plan: "free",
  period: null,
  status: null,
  endsAt: null,
  cancelAtEnd: false,
  current: null,
  choices: [
    { provider: "razorpay", plan: "pro", period: "monthly" },
    { provider: "razorpay", plan: "agency", period: "yearly" },
  ],
  tiers: [
    { plan: "pro", seats: 3, links: 1000 },
    { plan: "agency", seats: 20, links: 50000 },
  ],
};
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  workspace.plan = "free";
  workspace.billingProvider = null;
  workspace.stripeId = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useData.mockReset();
});
async function render(data: unknown) {
  useData.mockImplementation((key: string | null) => ({
    data: !key
      ? undefined
      : key.includes("?quote=")
        ? { amount: 49900, currency: "INR" }
        : data,
    mutate: vi.fn(),
  }));
  await act(async () =>
    root.render(
      <SubscriptionSettings fallback={<div>Original billing</div>} />,
    ),
  );
}
it("displays the selected provider's quoted price, interval, seats and quota", async () => {
  await render(initial);
  expect(host.textContent).toContain("₹499");
  expect(host.textContent).toContain("3 seats");
  const select = host.querySelectorAll("select")[1];
  await act(async () => {
    select.value = "agency";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.textContent).toContain("20 seats");
  expect(host.textContent).toContain("50,000");
  expect(
    useData.mock.calls.some(([key]) =>
      key?.includes("quote=razorpay&plan=agency&period=yearly"),
    ),
  ).toBe(true);
});
it("requests a confirmed period-end downgrade for the current workspace", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
  workspace.plan = "pro";
  workspace.billingProvider = "razorpay";
  await render({
    ...initial,
    plan: "pro",
    status: "active",
    period: "monthly",
    current: { provider: "razorpay", status: "active", resume: null },
  });
  const cancel = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Downgrade to Free",
  )!;
  await act(async () => cancel.click());
  expect(send).toHaveBeenCalledWith(
    "/api/workspaces/studio/billing/subscription",
    expect.objectContaining({ method: "POST" }),
  );
  expect(JSON.parse(send.mock.calls[0][1].body).action).toBe("cancel");
});
it("shows the existing legacy billing page when a Stripe customer is already attached", async () => {
  workspace.plan = "business";
  workspace.stripeId = "cus_legacy";
  await render(null);
  expect(host.textContent).toBe("Original billing");
});
it("displays invoice history without billing-write controls for a viewer", async () => {
  await render({ ...initial, canManage: false });
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector("a")?.getAttribute("href")).toBe(
    "/studio/settings/billing/invoices",
  );
});
