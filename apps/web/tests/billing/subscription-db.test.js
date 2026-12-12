// Run against a disposable database with BILLING_TEST_DATABASE_URL and the current Prisma schema.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as webhook } from "../../app/api/billing/webhooks/[provider]/route";
import { GET as invoices } from "../../app/api/workspaces/[idOrSlug]/billing/invoices/route";
import {
  POST as command,
  GET as summary,
} from "../../app/api/workspaces/[idOrSlug]/billing/subscription/route";
import { deleteWorkspace } from "../../lib/api/workspaces/delete-workspace";
import { gateways } from "../../lib/billing/providers";
import { prisma } from "../../lib/prisma";
import { envelope, secret } from "./fixtures";

vi.hoisted(() => {
  if (process.env.BILLING_TEST_DATABASE_URL)
    process.env.DATABASE_URL = process.env.BILLING_TEST_DATABASE_URL;
});
vi.mock("server-only", () => ({}));
vi.mock("../../lib/api/billing/recompute-workspace-usage", () => ({
  recomputeWorkspaceUsage: vi.fn(async () => ({ linksUsage: 37, usage: 95 })),
}));
vi.mock("../../lib/cron", () => ({
  qstash: { publishJSON: vi.fn().mockResolvedValue({}) },
}));
vi.mock("../../lib/storage", () => ({ storage: { delete: vi.fn() } }));
vi.mock("../../lib/auth", () => ({
  withWorkspace:
    (handler, opts) =>
    async (req, { id, permissions = ["billing.write", "workspaces.read"] }) => {
      if (!opts.requiredPermissions.every((p) => permissions.includes(p)))
        return new Response(null, { status: 403 });
      const workspace = await prisma.project.findUniqueOrThrow({
        where: { id },
      });
      return handler({
        req,
        workspace,
        permissions,
        session: { user: { email: "test@example.com" } },
        searchParams: Object.fromEntries(new URL(req.url).searchParams),
      });
    },
}));
describe.skipIf(!process.env.BILLING_TEST_DATABASE_URL)(
  "billing routes with Prisma",
  () => {
    let id;
    const makeRequest = (data) =>
      new Request(
        "https://app.example/api/billing",
        data
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(data),
            }
          : {},
      );
    const run = (data, permissions) =>
      command(makeRequest(data), { id, permissions });
    const workspace = () => prisma.project.findUniqueOrThrow({ where: { id } });
    const contract = () =>
      prisma.billingContract.findUniqueOrThrow({
        where: { currentWorkspaceId: id },
      });
    const start = (provider) =>
      run({ action: "checkout", provider, plan: "pro", period: "monthly" });
    function fixture(provider) {
      const api = gateways[provider];
      const state = {
        status: "active",
        price: "p1",
        start: new Date("2026-02-02T00:00:00Z"),
        end: new Date("2026-03-02T00:00:00Z"),
        cancelAtEnd: false,
      };
      vi.spyOn(api, "quote").mockImplementation(async (p) => ({
        amount: 49900,
        currency: "INR",
        interval: p === "p2" ? "year" : "month",
        count: 1,
      }));
      const create = vi.spyOn(api, "checkout").mockResolvedValue({
        id: "co-" + id,
        url: "https://provider.example/pay",
      });
      vi.spyOn(api, "subscriptionForCheckout").mockResolvedValue("sub-" + id);
      const snapshot = vi
        .spyOn(api, "snapshot")
        .mockImplementation(async () => ({ ...state }));
      vi.spyOn(api, "change").mockImplementation(async (_, price) => {
        state.price = price;
      });
      vi.spyOn(api, "cancel").mockImplementation(async () => {
        state.cancelAtEnd = true;
      });
      vi.spyOn(api, "abandon").mockResolvedValue();
      vi.spyOn(api, "invoices").mockResolvedValue([
        {
          id: "invoice1",
          total: 49900,
          currency: "INR",
          createdAt: state.start,
          stripeStatus: "paid",
          pdfUrl: "https://provider.example/receipt",
          description: "Subscription",
        },
      ]);
      return { state, create, snapshot };
    }
    async function send(
      provider,
      ref,
      eventId,
      externalId = "sub-" + id,
      mutate = false,
    ) {
      const { body, headers } = envelope(provider, ref, externalId, eventId);
      return webhook(
        new Request("https://app.example/notify", {
          method: "POST",
          headers,
          body: body + (mutate ? " " : ""),
        }),
        { params: Promise.resolve({ provider }) },
      );
    }
    beforeEach(async () => {
      id = "b-" + randomUUID();
      const prices = { pro_monthly: "p1", agency_yearly: "p2" };
      vi.stubEnv(
        "BILLING_PRICES",
        JSON.stringify({ stripe: prices, razorpay: prices, paddle: prices }),
      );
      for (const k of [
        "BILLING_STRIPE_WEBHOOK_SECRET",
        "RAZORPAY_WEBHOOK_SECRET",
        "PADDLE_WEBHOOK_SECRET",
        "STRIPE_SECRET_KEY",
        "RAZORPAY_KEY_ID",
        "RAZORPAY_KEY_SECRET",
        "PADDLE_API_KEY",
        "NEXT_PUBLIC_PADDLE_CLIENT_TOKEN",
      ])
        vi.stubEnv(k, secret);
      await prisma.project.create({
        data: { id, slug: id, name: id, billingCycleStart: 1 },
      });
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await prisma.project.delete({ where: { id } });
      await prisma.$disconnect();
    });
    it.each(["stripe", "razorpay", "paddle"])(
      "runs the full %s checkout, change, invoice and cancellation cycle",
      async (provider) => {
        const { state, create } = fixture(provider);
        expect((await start(provider)).status).toBe(200);
        expect((await (await start(provider)).json()).url).toBe(
          "https://provider.example/pay",
        );
        expect(create).toHaveBeenCalledTimes(1);
        const c = await contract();
        expect(await workspace()).toMatchObject({
          plan: "free",
          billingStatus: "pending",
        });
        expect(
          (await send(provider, c.id, "bad", undefined, true)).status,
        ).toBe(400);
        await send(provider, c.id, "wrong", "foreign-sub");
        expect((await workspace()).plan).toBe("free");
        const deliveries = await Promise.all([
          send(provider, c.id, "activated"),
          send(provider, c.id, "activated"),
        ]);
        expect(deliveries.map((r) => r.status)).toEqual([204, 204]);
        expect(
          await prisma.billingDelivery.count({ where: { contractId: c.id } }),
        ).toBe(1);
        expect(await workspace()).toMatchObject({
          plan: "pro",
          linksLimit: 1000,
          usersLimit: 3,
          billingCycleStart: 2,
          planPeriod: "monthly",
          billingCycleEndsAt: state.end,
        });
        await run({ action: "change", plan: "agency", period: "yearly" });
        expect(await workspace()).toMatchObject({
          plan: "agency",
          linksLimit: 600000,
          usersLimit: 20,
          planPeriod: "yearly",
        });
        await run({ action: "cancel" });
        expect((await workspace()).subscriptionCanceledAt).toBeTruthy();
        expect((await workspace()).plan).toBe("agency");
        state.status = "ended";
        await send(provider, c.id, "ended");
        expect(await workspace()).toMatchObject({
          plan: "free",
          linksLimit: 25,
          usersLimit: 1,
          billingStatus: "ended",
        });
        state.status = "active";
        await send(provider, c.id, "old-notice");
        expect((await workspace()).plan).toBe("free");
        expect(await (await invoices(makeRequest(), { id })).json()).toEqual([
          expect.objectContaining({ currency: "INR", total: 49900 }),
        ]);
      },
    );
    it("serializes simultaneous checkouts across providers", async () => {
      const stripe = fixture("stripe"),
        paddle = fixture("paddle");
      const results = await Promise.allSettled([
        start("stripe"),
        start("paddle"),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        stripe.create.mock.calls.length + paddle.create.mock.calls.length,
      ).toBe(1);
    });
    it("allows a second checkout only after abandoning the first", async () => {
      fixture("paddle");
      fixture("stripe");
      await start("paddle");
      const first = await contract();
      await run({ action: "abandon" });
      await start("stripe");
      await send("paddle", first.id, "late");
      expect((await contract()).provider).toBe("stripe");
      expect((await workspace()).plan).toBe("free");
    });
    it("surfaces transient provider errors for webhook retry without applying a partial update", async () => {
      const { snapshot } = fixture("stripe");
      await start("stripe");
      const c = await contract();
      snapshot.mockRejectedValueOnce(new Error("network"));
      await expect(send("stripe", c.id, "retry")).rejects.toThrow("network");
      expect(
        await prisma.billingDelivery.count({ where: { contractId: c.id } }),
      ).toBe(0);
      await send("stripe", c.id, "retry");
      expect((await workspace()).plan).toBe("pro");
    });
    it("hides checkout URLs from read-only members and rejects billing writes", async () => {
      fixture("stripe");
      await start("stripe");
      const data = await (
        await summary(makeRequest(), { id, permissions: ["workspaces.read"] })
      ).json();
      expect(data.current.resume).toBeNull();
      expect(
        (await run({ action: "cancel" }, ["workspaces.read"])).status,
      ).toBe(403);
    });
    it("keeps confirmed quotas during a scheduled Razorpay change and suppresses repeat requests", async () => {
      const { state } = fixture("razorpay");
      await start("razorpay");
      const c = await contract();
      await send("razorpay", c.id, "activate");
      const change = vi.mocked(gateways.razorpay.change).mockResolvedValue();
      const edit = { action: "change", plan: "agency", period: "yearly" };
      await run(edit);
      await run(edit);
      expect(change).toHaveBeenCalledTimes(1);
      expect(await workspace()).toMatchObject({ plan: "pro", usersLimit: 3 });
      expect((await contract()).pendingPrice).toBe("p2");
      state.price = "p2";
      await send("razorpay", c.id, "nextcycle");
      expect(await workspace()).toMatchObject({
        plan: "agency",
        usersLimit: 20,
      });
      expect((await contract()).pendingPrice).toBeNull();
    });
    it("revokes and restores quotas from the current provider snapshot on payment failure and recovery", async () => {
      const { state } = fixture("paddle");
      await start("paddle");
      const c = await contract();
      await send("paddle", c.id, "active");
      state.status = "past_due";
      await send("paddle", c.id, "failed");
      expect(await workspace()).toMatchObject({
        plan: "free",
        linksLimit: 25,
        billingStatus: "past_due",
      });
      state.status = "active";
      await send("paddle", c.id, "recovered");
      expect(await workspace()).toMatchObject({
        plan: "pro",
        linksLimit: 1000,
        paymentFailedAt: null,
      });
    });
    it("keeps the workspace accessible if cancellation fails during deletion and prevents renewed billing after retry", async () => {
      fixture("stripe");
      await start("stripe");
      const c = await contract();
      await send("stripe", c.id, "active");
      vi.mocked(gateways.stripe.cancel).mockRejectedValueOnce(
        new Error("provider unavailable"),
      );
      await expect(deleteWorkspace(await workspace())).rejects.toThrow(
        "provider unavailable",
      );
      expect((await workspace()).disabledAt).toBeNull();
      expect((await contract()).status).toBe("active");
      await deleteWorkspace(await workspace());
      expect((await workspace()).disabledAt).toBeTruthy();
      expect((await workspace()).subscriptionCanceledAt).toBeTruthy();
      expect(
        await prisma.billingContract.count({
          where: { currentWorkspaceId: id },
        }),
      ).toBe(0);
      await expect(start("stripe")).rejects.toMatchObject({ code: "conflict" });
    });
    it("uses annual quotas, recomputes monthly usage and disables paid capabilities on downgrade", async () => {
      fixture("stripe");
      await start("stripe");
      const c = await contract();
      await send("stripe", c.id, "activated");
      await run({ action: "change", plan: "agency", period: "yearly" });
      expect(await workspace()).toMatchObject({
        linksLimit: 600000,
        usageLimit: 12000000,
        usersLimit: 20,
      });
      await prisma.project.update({
        where: { id },
        data: {
          linksUsage: 16000,
          usage: 400000,
          webhookEnabled: true,
          conversionEnabled: true,
        },
      });
      await run({ action: "change", plan: "pro", period: "monthly" });
      expect(await workspace()).toMatchObject({
        plan: "pro",
        linksUsage: 37,
        usage: 95,
        linksLimit: 1000,
        usageLimit: 50000,
        webhookEnabled: false,
        conversionEnabled: false,
      });
    });
    it("preserves legacy paid Stripe subscriptions", async () => {
      const { create } = fixture("razorpay");
      await prisma.project.update({
        where: { id },
        data: { plan: "business", stripeId: id },
      });
      await expect(start("razorpay")).rejects.toMatchObject({
        code: "conflict",
      });
      expect(create).not.toHaveBeenCalled();
      expect((await workspace()).billingProvider).toBeNull();
    });
  },
);
