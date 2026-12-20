// This exercises the real scheduler across ALL due links. Use an isolated,
// empty local schema, never a development database with user data.
import { randomUUID } from "node:crypto";
import React from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../app/(ee)/api/cron/link-health/route";
import { bulkUpdateLinks } from "../../lib/api/links/bulk-update-links";
import { CHECK_INTERVAL_MS } from "../../lib/api/links/health";
import { processLink } from "../../lib/api/links/process-link";
import { updateLink } from "../../lib/api/links/update-link";
import { checkLinkHealth } from "../../lib/cron/link-health";
import { getHealthFallback } from "../../lib/middleware/utils/get-health-fallback";
import { prisma } from "../../lib/prisma";
import { formatRedisLink } from "../../lib/upstash/format-redis-link";
import { healthWebhookEventSchema } from "../../lib/webhook/schemas";
import {
  linkEventSchema,
  updateLinkBodySchema,
} from "../../lib/zod/schemas/links";

const { request, send, enqueue, enabled } = vi.hoisted(() => {
  const url = process.env.HEALTH_TEST_DATABASE_URL;
  if (url) {
    const db = new URL(url);
    if (
      !["localhost", "127.0.0.1"].includes(db.hostname) ||
      !/^\/bitli10_health_\w+$/.test(db.pathname)
    ) {
      throw new Error("Use a local disposable bitli10_health_* schema");
    }
    process.env.DATABASE_URL = url;
  }
  return {
    request: vi.fn(),
    send: vi.fn(),
    enqueue: vi.fn(),
    enabled: Boolean(url),
  };
});
vi.mock("../../lib/api/links/cache", () => ({
  linkCache: { set: vi.fn(), mset: vi.fn() },
}));
vi.mock("../../lib/tinybird", () => ({ recordLink: vi.fn() }));
vi.mock("../../lib/tinybird/record-link", () => ({ recordLink: vi.fn() }));
vi.mock("../../lib/cron", () => ({ qstash: { publishJSON: vi.fn() } }));
vi.mock("../../lib/planetscale", () => ({
  checkIfKeyExists: async () => false,
}));
vi.mock("../../lib/edge-config", () => ({}));
vi.mock("../../lib/folder/permissions", () => ({}));
vi.mock("../../lib/api/links/malicious-link-check", () => ({}));
vi.mock("../../lib/storage", () => ({}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../lib/api/safe-fetch-node", () => ({ safeFetchNode: request }));
vi.mock("@dub/email", () => ({ sendBatchEmail: send }));
vi.mock("../../lib/webhook/qstash", () => ({ sendWebhooks: enqueue }));

describe.skipIf(!enabled)("scheduled monitoring on MySQL", () => {
  let workspace, free, owner, member, domain, url, link, email;
  const read = () => prisma.link.findUniqueOrThrow({ where: { id: link.id } });
  const change = (data) => prisma.link.update({ where: { id: link.id }, data });
  const due = () =>
    change({
      lastCheckedAt: new Date(Date.now() - CHECK_INTERVAL_MS - 60_000),
    });
  const status = (code) =>
    request.mockImplementation(
      async () => new Response(null, { status: code }),
    );
  const makeLink = (key, extra = {}) => ({
    id: randomUUID(),
    domain,
    key,
    shortLink: `https://${domain}/${key}`,
    url,
    projectId: workspace,
    ...extra,
  });

  beforeEach(async () => {
    vi.stubGlobal("React", React);
    vi.stubEnv("CRON_SECRET", "secret");
    request.mockReset();
    send
      .mockReset()
      .mockResolvedValue({ data: { data: [{ id: "mail" }] }, error: null });
    enqueue.mockReset().mockResolvedValue([{ ok: true }]);
    workspace = randomUUID();
    free = randomUUID();
    owner = randomUUID();
    member = randomUUID();
    domain = workspace + ".test";
    url = "https://merchant.example.org/sale?token=private";
    email = owner + "@test.invalid";
    await prisma.project.createMany({
      data: [workspace, free].map((id) => ({
        id,
        name: id,
        slug: id,
        plan: id === workspace ? "business" : "free",
        billingCycleStart: 1,
        webhookEnabled: true,
      })),
    });
    await prisma.domain.create({
      data: {
        id: workspace,
        slug: domain,
        projectId: workspace,
        verified: true,
      },
    });
    await prisma.user.createMany({
      data: [
        { id: owner, email },
        { id: member, email: member + "@test.invalid" },
      ],
    });
    await prisma.projectUsers.createMany({
      data: [
        { userId: owner, role: "owner", projectId: workspace },
        { userId: member, role: "member", projectId: workspace },
      ],
    });
    await prisma.webhook.createMany({
      data: [workspace, free, owner, member].map((id) => ({
        id,
        projectId: id === free ? free : workspace,
        name: "Health",
        secret: "test",
        url: "https://hooks.example.org",
        triggers:
          id === owner ? ["link.updated"] : ["link.broken", "link.expiring"],
        disabledAt: id === member ? new Date() : null,
      })),
    });
    link = await prisma.link.create({
      data: makeLink("sale", {
        fallbackOnFailure: true,
        expiredUrl: "https://backup.example.org",
      }),
    });
    status(200);
  });
  afterEach(async () => {
    const where = { projectId: { in: [workspace, free] } };
    await prisma.link.deleteMany({ where });
    await prisma.domain.deleteMany({ where });
    await prisma.webhook.deleteMany({ where });
    await prisma.projectUsers.deleteMany({ where });
    await prisma.user.deleteMany({ where: { id: { in: [owner, member] } } });
    await prisma.project.deleteMany({
      where: { id: { in: [workspace, free] } },
    });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("authenticates cron and checks only due, active paid HTTP links", async () => {
    const invoke = (token) =>
      GET(
        new Request("https://app.example.org/api/cron/link-health", {
          headers: { authorization: "Bearer " + token },
        }),
      );
    expect((await invoke("wrong")).status).toBe(401);
    expect(request).not.toHaveBeenCalled();
    await prisma.link.createMany({
      data: [
        makeLink("free", { projectId: free }),
        makeLink("archived", { archived: true }),
        makeLink("disabled", { disabledAt: new Date() }),
        makeLink("expired", { expiresAt: new Date(Date.now() - 1000) }),
        makeLink("recent", { lastCheckedAt: new Date() }),
        makeLink("other", { url: "sms:+12025550123" }),
        makeLink("orphan", { projectId: null }),
      ],
    });
    try {
      expect(await (await invoke("secret")).json()).toEqual({
        selected: 1,
        checked: 1,
        broken: 0,
        errors: 0,
      });
      expect(await read()).toMatchObject({
        healthStatus: "healthy",
        lastStatusCode: 200,
        lastCheckedAt: expect.any(Date),
        updatedAt: link.updatedAt,
      });
      expect((await checkLinkHealth()).selected).toBe(0);
      expect(request).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
    } finally {
      await prisma.link.deleteMany({ where: { domain, projectId: null } });
    }
  });

  it("delivers each alert once to owners and active subscribers, rearms after recovery and a new expiry", async () => {
    const expiresAt = new Date(Date.now() + 48 * 3600_000);
    await change({ expiresAt });
    status(404);
    const cached = formatRedisLink(link);
    const backup = () => getHealthFallback(cached, domain, link.key);
    expect(await backup()).toBeUndefined();
    expect(await checkLinkHealth()).toMatchObject({
      checked: 1,
      broken: 1,
      errors: 0,
    });
    expect(await backup()).toBe(link.expiredUrl);
    expect(send).toHaveBeenCalledTimes(2);
    const messages = (
      await Promise.all(
        send.mock.calls.map(async ([batch]) => {
          expect(batch).toHaveLength(1);
          expect(batch[0].to).toBe(email);
          const stream = await renderToReadableStream(batch[0].react);
          await stream.allReady;
          return new Response(stream).text();
        }),
      )
    ).join(" ");
    expect(messages).toContain("HTTP 404");
    expect(messages).toContain(expiresAt.toUTCString());
    expect(messages).not.toContain("token=private");
    expect(enqueue.mock.calls.map(([job]) => job.trigger).sort()).toEqual([
      "link.broken",
      "link.expiring",
    ]);
    for (const [job] of enqueue.mock.calls) {
      expect(job.webhooks.map((hook) => hook.id)).toEqual([workspace]);
      expect(healthWebhookEventSchema.parse(job.data)).toMatchObject({
        linkId: link.id,
        lastStatusCode: 404,
        expiresAt: expiresAt.toISOString(),
      });
      expect(JSON.stringify(job.data)).not.toContain("token=private");
    }
    await due();
    expect((await checkLinkHealth()).checked).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenCalledTimes(2);
    status(204);
    await due();
    await checkLinkHealth();
    expect(await backup()).toBeUndefined();
    status(503);
    await change({
      expiresAt: new Date(Date.now() + 24 * 3600_000),
      lastCheckedAt: null,
    });
    await checkLinkHealth();
    expect(send).toHaveBeenCalledTimes(4);
    expect(enqueue).toHaveBeenCalledTimes(4);
    expect(await backup()).toBe(link.expiredUrl);
    await prisma.project.update({
      where: { id: workspace },
      data: { plan: "free" },
    });
    expect(await backup()).toBeUndefined();
  });

  it("retries only the failed delivery channel", async () => {
    status(500);
    enqueue.mockResolvedValueOnce([{ ok: false }]);
    expect((await checkLinkHealth()).errors).toBe(1);
    expect(await read()).toMatchObject({
      brokenEmailSent: true,
      brokenWebhookSent: false,
    });
    await due();
    expect((await checkLinkHealth()).errors).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(await read()).toMatchObject({ brokenWebhookSent: true });
  });

  it("lets only one concurrent run commit the same check and send its alerts", async () => {
    let release;
    const bothSelected = new Promise((resolve) => {
      release = resolve;
    });
    request.mockImplementation(async (_url, { method }) => {
      if (method === "HEAD") {
        if (request.mock.calls.length === 2) release();
        await bothSelected;
      }
      return new Response(null, { status: 502 });
    });
    const results = await Promise.all([checkLinkHealth(), checkLinkHealth()]);
    expect(results[0].checked + results[1].checked).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("discards stale work on a destination edit or workspace disable during a probe", async () => {
    status(500);
    request.mockImplementationOnce(async () => {
      await change({ url: url.replace("sale", "Sale") });
      return new Response(null, { status: 404 });
    });
    expect((await checkLinkHealth()).checked).toBe(0);
    request.mockImplementationOnce(async () => {
      await prisma.project.update({
        where: { id: workspace },
        data: { disabledAt: new Date() },
      });
      return new Response(null, { status: 404 });
    });
    expect((await checkLinkHealth()).checked).toBe(0);
    expect((await checkLinkHealth()).selected).toBe(0);
    expect((await read()).lastCheckedAt).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("applies the plan gate in the shared write path even without an expiry date", async () => {
    const parse = (plan, expiredUrl) =>
      processLink({
        workspace: { id: workspace, plan, users: [] },
        payload: {
          domain,
          key: "sale",
          url,
          expiredUrl,
          fallbackOnFailure: true,
        },
        skipKeyChecks: true,
      });
    expect((await parse("free", link.expiredUrl)).code).toBe("forbidden");
    expect((await parse("unknown", link.expiredUrl)).code).toBe("forbidden");
    expect((await parse("pro", undefined)).code).toBe("unprocessable_entity");
    expect((await parse("pro", link.shortLink)).code).toBe(
      "unprocessable_entity",
    );
    for (const plan of ["pro", "business", "agency"]) {
      const response = await parse(plan, link.expiredUrl);
      expect(response.error).toBeNull();
      expect(response.link.fallbackOnFailure).toBe(true);
    }
  });

  it("preserves server-owned results on a title edit but resets them on single and bulk URL changes", async () => {
    status(502);
    await checkLinkHealth();
    const patch = async (body) => {
      const oldLink = await read();
      const processed = await processLink({
        workspace: { id: workspace, plan: "business", users: [] },
        payload: { ...oldLink, ...updateLinkBodySchema.parse(body) },
        skipKeyChecks: true,
      });
      expect(processed.error).toBeNull();
      return updateLink({ oldLink, updatedLink: processed.link });
    };
    const edited = await patch({
      title: "New title",
      lastStatusCode: 200,
      healthStatus: "healthy",
    });
    expect(edited).toMatchObject({
      healthStatus: "broken",
      lastStatusCode: 502,
    });
    expect(edited).not.toHaveProperty("brokenEmailSent");
    expect(linkEventSchema.parse(edited).lastCheckedAt).toBeInstanceOf(Date);
    const result = await patch({ url: "https://fresh.example.org/new" });
    expect(result).toMatchObject({
      lastCheckedAt: null,
      lastStatusCode: null,
      healthStatus: "unknown",
    });
    expect((await read()).brokenEmailSent).toBe(false);
    await checkLinkHealth();
    await bulkUpdateLinks({
      workspaceId: workspace,
      linkIds: [link.id],
      data: { url: "https://another.example.org/" },
    });
    expect(await read()).toMatchObject({
      lastCheckedAt: null,
      lastStatusCode: null,
      healthStatus: "unknown",
      brokenWebhookSent: false,
    });
  });

  it("notifies for an approaching expiry independently of network failures and honors changed windows", async () => {
    request.mockRejectedValue(new Error("network"));
    await change({ expiresAt: new Date(Date.now() + 96 * 3600_000) });
    expect((await checkLinkHealth()).checked).toBe(1);
    expect((await read()).healthStatus).toBe("unreachable");
    expect(send).not.toHaveBeenCalled();
    await change({
      expiresAt: new Date(Date.now() + 12 * 3600_000),
      lastCheckedAt: null,
    });
    expect((await checkLinkHealth()).checked).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0].trigger).toBe("link.expiring");
    expect(
      await getHealthFallback(formatRedisLink(link), domain, link.key),
    ).toBeUndefined();
  });

  it("bounds the batch, drains subsequent rows and handles expiry even without HTTP", async () => {
    await prisma.link.createMany({
      data: Array.from({ length: 41 }, (_, i) => makeLink("bulk" + i)),
    });
    await change({
      url: "mailto:support@example.org",
      expiresAt: new Date(Date.now() + 3600_000),
    });
    expect((await checkLinkHealth()).checked).toBe(40);
    expect((await checkLinkHealth()).checked).toBe(2);
    expect(request).toHaveBeenCalledTimes(41);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0].trigger).toBe("link.expiring");
  });
});
