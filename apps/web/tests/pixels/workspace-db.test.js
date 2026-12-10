import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH as editLink } from "../../app/api/links/[linkId]/route";
import { POST as createLink } from "../../app/api/links/route";
import { DELETE, PATCH } from "../../app/api/pixels/[pixelId]/route";
import { GET, POST } from "../../app/api/pixels/route";
import { getActivePixels } from "../../lib/pixels/delivery";
import { pixelWrite } from "../../lib/pixels/relations";
import { prisma } from "../../lib/prisma";

// Opt in with a disposable database containing the current Prisma schema.
vi.hoisted(() => {
  if (process.env.PIXEL_TEST_DATABASE_URL)
    process.env.DATABASE_URL = process.env.PIXEL_TEST_DATABASE_URL;
});
vi.mock("server-only", () => ({}));
vi.mock("../../lib/auth", () => ({
  withWorkspace: (handler, options) => async (req, context) => {
    const { workspace, permissions } = context;
    if (!options.requiredPermissions.every((p) => permissions.includes(p)))
      return new Response(null, { status: 403 });
    return handler({
      workspace,
      permissions,
      req,
      session: { user: { id: "pixel-owner" } },
      headers: new Headers(),
      params: context.params || {},
      searchParams: Object.fromEntries(new URL(req.url).searchParams),
    });
  },
}));
vi.mock("../../lib/api/links", async () => ({
  createLink: (await import("../../lib/api/links/create-link")).createLink,
  updateLink: (await import("../../lib/api/links/update-link")).updateLink,
  processLink: (await import("../../lib/api/links/process-link")).processLink,
}));
vi.mock("../../lib/planetscale", () => ({ getRandomKey: () => randomUUID() }));
vi.mock("../../lib/planetscale/connection", () => ({
  conn: {
    execute: async (sql, params) => ({
      rows: await prisma.$queryRawUnsafe(sql, ...params),
    }),
  },
}));
vi.mock("../../lib/api/links/cache", () => ({
  linkCache: { set: async () => {} },
}));
vi.mock("../../lib/tinybird", () => ({ recordLink: async () => {} }));
vi.mock("../../lib/webhook/publish", () => ({
  sendWorkspaceWebhook: async () => {},
}));
vi.mock("../../lib/upstash/redis-streams/workspace-links-usage", () => ({
  publishWorkspaceLinksUsageEvent: async () => {},
}));

describe.skipIf(!process.env.PIXEL_TEST_DATABASE_URL)(
  "workspace pixel integration",
  () => {
    const suffix = randomUUID();
    const id = "pixel-" + suffix;
    const foreignId = "other-" + suffix;
    const domain = suffix + ".example";
    const ctx = (projectId = id, plan = "pro") => ({
      workspace: {
        id: projectId,
        plan,
        linksLimit: 1000,
        linksUsage: 0,
        users: [{ role: "owner" }],
      },
      permissions: ["links.read", "links.write", "workspaces.write"],
    });
    const request = (body, path = "/api/pixels") =>
      new Request(
        "https://app.example" + path,
        body
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
    const data = (n) => ({
      name: "Account " + n,
      provider: "META",
      externalId: String(1234500 + n),
    });
    const create = async (n, projectId) =>
      (await POST(request(data(n)), ctx(projectId))).json();
    const plan = (value) =>
      prisma.project.update({ where: { id }, data: { plan: value } });
    const selection = (pixelIds) => ({ pixelIds, delayMs: 0 });
    let own, foreign;
    beforeEach(async () => {
      for (const projectId of [id, foreignId])
        await prisma.project.create({
          data: {
            id: projectId,
            slug: projectId,
            name: projectId,
            billingCycleStart: 1,
            plan: "pro",
          },
        });
      await prisma.domain.create({
        data: {
          id: "dm-" + suffix,
          slug: domain,
          projectId: id,
          primary: true,
        },
      });
      own = await create(1);
      foreign = await create(1, foreignId);
    });
    afterEach(async () => {
      await prisma.project.deleteMany({
        where: { id: { in: [id, foreignId] } },
      });
      await prisma.$disconnect();
    });
    it("validates permissions, rejects duplicates and serializes competition for the final slot", async () => {
      expect(
        (
          await POST(request(data(2)), {
            ...ctx(),
            permissions: ["links.read"],
          })
        ).status,
      ).toBe(403);
      await expect(create(1)).rejects.toMatchObject({ code: "conflict" });
      await create(2);
      const results = await Promise.allSettled(
        [3, 4, 5, 6].map((n) => create(n)),
      );
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(await prisma.pixel.count({ where: { projectId: id } })).toBe(3);
    });
    it("assigns a pixel through link creation and scopes catalog, editing and deletion to its workspace", async () => {
      const payload = {
        url: "https://shop.example/sale",
        retargeting: selection([own.id]),
      };
      await expect(
        createLink(
          request({ ...payload, retargeting: selection([foreign.id]) }),
          ctx(),
        ),
      ).rejects.toMatchObject({ code: "unprocessable_entity" });
      const link = await (await createLink(request(payload), ctx())).json();
      const catalog = await (
        await GET(request(null, "/api/pixels?linkId=" + link.id), ctx())
      ).json();
      expect(catalog.items).toHaveLength(1);
      expect(catalog.selection).toEqual(selection([own.id]));
      expect(await getActivePixels(link.id, id)).toEqual({
        tags: [{ provider: "META", externalId: data(1).externalId }],
        delayMs: 0,
      });
      const context = { ...ctx(), params: { linkId: link.id } };
      await editLink(request({ url: "https://shop.example/updated" }), context);
      expect(await getActivePixels(link.id, id)).toMatchObject({ delayMs: 0 });
      await editLink(request({ retargeting: selection([]) }), context);
      expect(await getActivePixels(link.id, id)).toBeNull();
      await editLink(request({ retargeting: selection([own.id]) }), context);
      for (const handler of [PATCH, DELETE])
        await expect(
          handler(request(data(9)), {
            ...ctx(foreignId),
            params: { pixelId: own.id },
          }),
        ).rejects.toMatchObject({ code: "not_found" });
      expect(
        (
          await PATCH(request(data(9)), {
            ...ctx(),
            params: { pixelId: own.id },
          })
        ).status,
      ).toBe(204);
      expect((await getActivePixels(link.id, id)).tags[0].externalId).toBe(
        data(9).externalId,
      );
    });
    it("enforces downgrades on delivery, supports detachment and removes joins on pixel deletion", async () => {
      const link = await (
        await createLink(request({ url: "https://shop.example/season" }), ctx())
      ).json();
      await create(2);
      await create(3);
      await plan("business");
      const last = await create(10);
      const assign = (ids) =>
        prisma.link.update({
          where: { id: link.id },
          data: pixelWrite(selection(ids), id, true),
        });
      await assign([last.id]);
      expect((await getActivePixels(link.id, id)).tags).toHaveLength(1);
      await plan("pro");
      expect(await getActivePixels(link.id, id)).toBeNull();
      await assign([]);
      expect(await prisma.linkPixel.count({ where: { linkId: link.id } })).toBe(
        0,
      );
      await assign([own.id]);
      await plan("free");
      expect(await getActivePixels(link.id, id)).toBeNull();
      await expect(create(11)).rejects.toMatchObject({ code: "forbidden" });
      await DELETE(request(), {
        ...ctx(id, "free"),
        params: { pixelId: own.id },
      });
      expect(await prisma.linkPixel.count({ where: { linkId: link.id } })).toBe(
        0,
      );
    });
  },
);
