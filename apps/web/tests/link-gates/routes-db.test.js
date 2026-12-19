// Set GATE_TEST_DATABASE_URL only for a disposable database with this branch's schema.
import { NextRequest } from "next/server";
import { createHmac, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as dashboard } from "../../app/api/link-unlocks/route";
import { GET, POST } from "../../app/password/[linkId]/redeem/route";
import { createLink } from "../../lib/api/links/create-link";
import { processLink } from "../../lib/api/links/process-link";
import { updateLink } from "../../lib/api/links/update-link";
import { gateChallenge, gateForKey } from "../../lib/link-gates/access";
import { cookieName } from "../../lib/link-gates/tokens";
import { prisma } from "../../lib/prisma";
import {
  createLinkBodySchema,
  linkEventSchema,
  updateLinkBodySchema,
} from "../../lib/zod/schemas/links";

const { limit, enqueue, jobs } = vi.hoisted(() => {
  if (process.env.GATE_TEST_DATABASE_URL)
    process.env.DATABASE_URL = process.env.GATE_TEST_DATABASE_URL;
  return { limit: vi.fn(), enqueue: vi.fn(), jobs: [] };
});
vi.mock("../../lib/cron", () => ({ qstash: { publishJSON: vi.fn() } }));
vi.mock("../../lib/tinybird", () => ({ recordLink: vi.fn() }));
vi.mock("../../lib/upstash/redis-streams/workspace-links-usage", () => ({
  publishWorkspaceLinksUsageEvent: vi.fn(),
}));
vi.mock("../../lib/api/links/cache", () => ({ linkCache: { set: vi.fn() } }));
vi.mock("../../lib/planetscale", () => ({
  checkIfKeyExists: async () => false,
}));
vi.mock("../../lib/edge-config", () => ({}));
vi.mock("../../lib/folder/permissions", () => ({}));
vi.mock("../../lib/api/links/malicious-link-check", () => ({}));
vi.mock("../../lib/storage", () => ({}));
vi.mock("server-only", () => ({}));
vi.mock("../../lib/upstash", () => ({ ratelimit: () => ({ limit }) }));
vi.mock("../../lib/webhook/qstash", () => ({ sendWebhooks: enqueue }));
vi.mock("@vercel/functions", () => ({
  ipAddress: () => "127.0.0.1",
  waitUntil: (promise) => jobs.push(promise),
}));
vi.mock("../../lib/auth", () => ({ withWorkspace: (handler) => handler }));

describe.skipIf(!process.env.GATE_TEST_DATABASE_URL)(
  "link unlock routes with Prisma",
  () => {
    let projectId, other, host, origin, link, access, ctx, api;
    const email = "visitor@example.org";
    const url = "https://private.example.org/files";
    const checkoutUrl = "https://checkout.example.org/pay";
    const request = (query = "", cookie = "", init = {}) =>
      new NextRequest(origin + "/book" + query, {
        ...init,
        headers: { host, origin, cookie, ...init.headers },
      });
    const submit = (address = email, headers = {}) =>
      POST(
        request("", "", {
          method: "POST",
          headers,
          body: new URLSearchParams({ email: address, amount: "1" }),
        }),
        ctx,
      );
    const getGate = () => gateForKey(host, "book");
    const cookie = (result, name) =>
      `${name}=${result.cookies.get(name).value}`;
    const report = (searchParams = {}, role = "owner", token = null) =>
      dashboard({
        workspace: { id: projectId, plan: "business", users: [{ role }] },
        searchParams,
        token,
      });
    beforeEach(async () => {
      limit.mockReset().mockResolvedValue({ success: true });
      enqueue.mockReset().mockResolvedValue([]);
      projectId = randomUUID();
      other = randomUUID();
      host = `${projectId}.test`;
      origin = `https://${host}`;
      vi.stubEnv("LINK_GATE_SECRET", randomUUID());
      vi.stubEnv(
        "LINK_GATE_ACCOUNTS",
        JSON.stringify({
          [`ws_${projectId}`]: {
            stripeSecretKey: "sk_test_one",
            razorpay: { keyId: "rzp_example", keySecret: "example" },
          },
        }),
      );
      api = vi.fn();
      vi.stubGlobal("fetch", api);
      await prisma.project.createMany({
        data: [projectId, other].map((id) => ({
          id,
          name: id,
          slug: id,
          plan: "business",
          billingCycleStart: 1,
          webhookEnabled: true,
        })),
      });
      await prisma.webhook.createMany({
        data: [projectId, other].map((id) => ({
          id,
          projectId: id,
          url: "https://hooks.example.org",
          name: "Gate",
          secret: "test",
          triggers: ["link.unlocked"],
        })),
      });
      link = await prisma.link.create({
        data: {
          id: randomUUID(),
          domain: host,
          key: "book",
          shortLink: origin + "/book",
          url,
          projectId,
          gateMode: "EMAIL_GATE",
        },
      });
      access = cookieName(link.id, "access");
      ctx = { params: Promise.resolve({ linkId: link.id }) };
    });
    afterEach(async () => {
      await Promise.all(jobs.splice(0));
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await prisma.link.deleteMany({
        where: { projectId: { in: [projectId, other] } },
      });
      await prisma.domain.deleteMany({ where: { projectId } });
      await prisma.webhook.deleteMany({
        where: { projectId: { in: [projectId, other] } },
      });
      await prisma.project.deleteMany({
        where: { id: { in: [projectId, other] } },
      });
    });

    it("enforces the gate on link writes and round-trips creator settings through Prisma", async () => {
      await prisma.domain.create({
        data: { id: randomUUID(), projectId, slug: host, verified: true },
      });
      const workspace = {
        id: projectId,
        plan: "pro",
        users: [{ role: "owner" }],
      };
      const settings = {
        gateMode: "PAYWALL_GATE",
        gateProvider: "stripe",
        gateAmount: 2000,
        gateCurrency: "USD",
      };
      const body = createLinkBodySchema.parse({
        url,
        domain: host,
        key: "offer",
        ...settings,
      });
      const free = await processLink({
        workspace: { ...workspace, plan: "free" },
        payload: { ...body },
      });
      expect(free.code).toBe("forbidden");
      const result = await processLink({ workspace, payload: body });
      expect(result.error).toBeNull();
      const created = await createLink(result.link);
      expect(linkEventSchema.parse(created)).toMatchObject(settings);
      const oldLink = await prisma.link.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(oldLink).toMatchObject(settings);
      const patch = updateLinkBodySchema.parse({
        gateMode: "EMAIL_GATE",
        gateAmount: null,
        gateProvider: null,
        gateCurrency: null,
      });
      const modified = await processLink({
        workspace,
        payload: { ...oldLink, ...patch },
        skipKeyChecks: true,
      });
      expect(modified.error).toBeNull();
      await updateLink({ oldLink, updatedLink: modified.link });
      expect(await gateForKey(host, "offer")).toMatchObject(patch);
    });

    it("blocks untrusted and rate-limited submissions", async () => {
      expect((await submit(email, { host: "foreign.test" })).status).toBe(404);
      expect(
        (await submit(email, { origin: "https://foreign.test" })).status,
      ).toBe(403);
      expect((await submit("invalid")).headers.get("location")).toContain(
        "gate_error=invalid",
      );
      limit.mockResolvedValueOnce({ success: false });
      expect((await submit()).headers.get("location")).toContain(
        "gate_error=busy",
      );
      expect(await prisma.linkUnlock.count({ where: { projectId } })).toBe(0);
      expect(enqueue).not.toHaveBeenCalled();
    });

    it("captures once, publishes only to subscribed workspace webhooks and checks the grant before redirect", async () => {
      const gate = await getGate();
      const challenge = gateChallenge(request("?pw=guess"), gate);
      expect(challenge.headers.get("x-middleware-rewrite")).toContain(
        `/password/${link.id}/access`,
      );
      expect(challenge.headers.get("cache-control")).toContain("no-store");
      expect(challenge.headers.get("location")).toBeNull();
      const first = await submit("  Visitor@EXAMPLE.ORG ");
      expect(first.status).toBe(303);
      expect(first.headers.get("location")).toBe(link.shortLink);
      expect(first.cookies.get(access)).toMatchObject({
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        maxAge: 900,
      });
      const signed = cookie(first, access);
      expect(gateChallenge(request("", signed), gate)).toBeNull();
      expect(gateChallenge(request("", signed + "x"), gate)).not.toBeNull();
      expect(
        gateChallenge(request("", signed), { ...gate, url: url + "/changed" }),
      ).not.toBeNull();
      expect((await submit()).cookies.has(access)).toBe(true);
      await Promise.all(jobs);
      expect(await prisma.linkUnlock.count({ where: { projectId } })).toBe(1);
      expect(enqueue).toHaveBeenCalledTimes(1);
      const event = enqueue.mock.calls[0][0];
      expect(event).toMatchObject({
        trigger: "link.unlocked",
        webhooks: [{ id: projectId }],
        data: { mode: "EMAIL_GATE", email, linkId: link.id, provider: null },
      });
      expect(event.data).not.toHaveProperty("fingerprint");
      expect(event.data).not.toHaveProperty("url");
      await prisma.project.update({
        where: { id: projectId },
        data: { plan: "free" },
      });
      expect(gateChallenge(request("", signed), await getGate()).status).toBe(
        410,
      );
      expect((await submit()).status).toBe(404);
    });

    it("blocks expired and disabled links, and sends www visitors to the canonical gate", async () => {
      const gate = await getGate();
      expect(
        gateChallenge(
          request("", "", { headers: { host: "www." + host } }),
          gate,
        ).headers.get("location"),
      ).toBe(link.shortLink);
      for (const field of ["disabledAt", "expiresAt"]) {
        expect(
          gateChallenge(request(), { ...gate, [field]: new Date(0) }).status,
        ).toBe(410);
      }
      await prisma.link.update({
        where: { id: link.id },
        data: { gateMode: null },
      });
      expect(await getGate()).toBeNull();
      expect((await submit()).status).toBe(404);
    });

    it("limits exports to owners, quotes CSV fields and hides transferred and pending records", async () => {
      expect((await report({ export: "leads" }, "member")).status).toBe(403);
      expect((await report({ export: "unlocks" }, "owner", {})).status).toBe(
        403,
      );
      expect((await report({ export: "anything" })).status).toBe(400);
      expect(
        await (await report({ view: "settings" }, "member")).json(),
      ).toEqual({ signing: true, stripe: true, razorpay: true });
      await submit();
      await prisma.linkUnlock.createMany({
        data: [
          ...Array.from({ length: 501 }, (_, i) => ({
            projectId,
            linkId: link.id,
            email: `a${i}@example.org`,
            mode: "EMAIL_GATE",
            fingerprint: "hash",
            unlockedAt: new Date(),
          })),
          {
            projectId,
            linkId: link.id,
            email: '=test,"formula"',
            mode: "PAYWALL_GATE",
            fingerprint: "hash",
            unlockedAt: new Date(),
            paymentId: "pi_123",
            amount: 1000,
            currency: "USD",
          },
          {
            projectId,
            linkId: link.id,
            email: "pending@example.org",
            mode: "PAYWALL_GATE",
            fingerprint: "hash",
          },
          {
            projectId: other,
            linkId: link.id,
            email: "foreign@example.org",
            mode: "EMAIL_GATE",
            fingerprint: "hash",
            unlockedAt: new Date(),
          },
        ],
      });
      expect(await (await report()).json()).toMatchObject({
        leads: 502,
        unlocks: 503,
      });
      const response = await report({ export: "unlocks" });
      expect(response.headers.get("content-disposition")).toContain(
        "link-unlocks.csv",
      );
      expect(response.headers.get("cache-control")).toContain("no-store");
      const csv = await response.text();
      expect(csv.trim().split("\r\n")).toHaveLength(504);
      expect(csv).toContain(email);
      expect(csv).toContain(`"'=test,""formula"""`);
      expect(csv).not.toMatch(
        /foreign@|pending@|private.example.org|sk_test_one/,
      );
      expect(await (await report({ export: "leads" })).text()).not.toContain(
        "pi_123",
      );
      await prisma.link.update({
        where: { id: link.id },
        data: { projectId: other },
      });
      expect(await (await report()).json()).toMatchObject({
        leads: 0,
        unlocks: 0,
      });
    });

    async function price(provider) {
      await prisma.link.update({
        where: { id: link.id },
        data: {
          gateMode: "PAYWALL_GATE",
          gateAmount: 1499,
          gateCurrency: provider === "stripe" ? "USD" : "INR",
          gateProvider: provider,
        },
      });
    }
    async function checkout(provider) {
      await price(provider);
      const id = provider === "stripe" ? "cs_test_123" : "plink_example";
      api.mockResolvedValueOnce(
        Response.json({ id, url: checkoutUrl, short_url: checkoutUrl }),
      );
      const response = await submit();
      expect(response.headers.get("location")).toBe(checkoutUrl);
      expect(response.cookies.has(access)).toBe(false);
      const order = await prisma.linkUnlock.findFirstOrThrow({
        where: { projectId },
      });
      expect(order.unlockedAt).toBeNull();
      expect(await (await report()).json()).toMatchObject({ unlocks: 0 });
      expect(enqueue).not.toHaveBeenCalled();
      const token = cookie(response, cookieName(order.id, "checkout"));
      expect(gateChallenge(request("", token), await getGate())).not.toBeNull();
      return { order, token, init: api.mock.calls[0][1] };
    }
    it("uses the saved Stripe session and checks browser, payment state, total, currency and reference", async () => {
      const { order, token, init } = await checkout("stripe");
      const query = `?__gate_checkout=${order.id}`;
      expect(init.headers.Authorization).toBe("Bearer sk_test_one");
      expect(init.body.get("line_items[0][price_data][unit_amount]")).toBe(
        "1499",
      );
      expect(init.body.get("success_url")).toBe(link.shortLink + query);
      expect(init.body.get("mode")).toBe("payment");
      expect((await GET(request(query), ctx)).cookies.has(access)).toBe(false);
      expect(api).toHaveBeenCalledTimes(1);
      const data = {
        id: order.checkoutId,
        mode: "payment",
        status: "complete",
        payment_status: "paid",
        client_reference_id: order.id,
        amount_total: 1499,
        currency: "usd",
        payment_intent: "pi_test123",
      };
      for (const change of [
        { payment_status: "unpaid" },
        { status: "open" },
        { amount_total: 10 },
        { currency: "inr" },
        { client_reference_id: "other" },
        { id: "wrong" },
      ]) {
        api.mockResolvedValueOnce(Response.json({ ...data, ...change }));
        expect(
          (await GET(request(query, token), ctx)).cookies.has(access),
        ).toBe(false);
      }
      expect(enqueue).not.toHaveBeenCalled();
      api.mockImplementation(async () => Response.json(data));
      const callbacks = await Promise.all([
        GET(request(query, token), ctx),
        GET(request(query, token), ctx),
      ]);
      expect(callbacks.filter((r) => r.cookies.has(access))).toHaveLength(1);
      const success = callbacks.find((r) => r.cookies.has(access));
      expect(success.headers.get("location")).toBe(link.shortLink);
      expect(
        gateChallenge(request("", cookie(success, access)), await getGate()),
      ).toBeNull();
      await Promise.all(jobs);
      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue.mock.calls[0][0].data).toMatchObject({
        provider: "stripe",
        amount: 1499,
        mode: "PAYWALL_GATE",
        email,
      });
      expect(await (await report({ export: "unlocks" })).text()).toContain(
        "pi_test123",
      );
      expect((await GET(request(query, token), ctx)).cookies.has(access)).toBe(
        false,
      );
    });

    it("requires the Razorpay callback signature and independently retrieves full payment", async () => {
      const { order, token, init } = await checkout("razorpay");
      expect(JSON.parse(init.body)).toMatchObject({
        amount: 1499,
        currency: "INR",
        accept_partial: false,
        reference_id: order.id,
        callback_url: link.shortLink,
        callback_method: "get",
      });
      const query = new URLSearchParams({
        razorpay_payment_link_id: order.checkoutId,
        razorpay_payment_link_reference_id: order.id,
        razorpay_payment_link_status: "paid",
        razorpay_payment_id: "pay_real",
        razorpay_signature: "fake",
      });
      const redeem = () => GET(request("?" + query, token), ctx);
      expect((await redeem()).cookies.has(access)).toBe(false);
      expect(api).toHaveBeenCalledTimes(1);
      query.set(
        "razorpay_signature",
        createHmac("sha256", "example")
          .update(`${order.checkoutId}|${order.id}|paid|pay_real`)
          .digest("hex"),
      );
      const paid = {
        id: order.checkoutId,
        reference_id: order.id,
        amount: 1499,
        currency: "INR",
        status: "paid",
        amount_paid: 1499,
      };
      api.mockResolvedValueOnce(Response.json({ ...paid, amount_paid: 1099 }));
      expect((await redeem()).cookies.has(access)).toBe(false);
      api.mockResolvedValueOnce(Response.json(paid));
      expect((await redeem()).cookies.has(access)).toBe(true);
      expect(api.mock.calls.at(-1)[0]).toBe(
        "https://api.razorpay.com/v1/payment_links/plink_example",
      );
      expect(
        await prisma.linkUnlock.findUnique({ where: { id: order.id } }),
      ).toMatchObject({ paymentId: "pay_real", unlockedAt: expect.any(Date) });
      await Promise.all(jobs);
      expect(enqueue).toHaveBeenCalledTimes(1);
    });
    it("fails closed on provider errors and removes failed attempts", async () => {
      await price("stripe");
      api.mockResolvedValueOnce(new Response(null, { status: 500 }));
      const result = await submit();
      expect(result.headers.get("location")).toContain("gate_error=checkout");
      expect(result.cookies.has(access)).toBe(false);
      expect(await prisma.linkUnlock.count({ where: { projectId } })).toBe(0);
      expect(enqueue).not.toHaveBeenCalled();
    });
  },
);
