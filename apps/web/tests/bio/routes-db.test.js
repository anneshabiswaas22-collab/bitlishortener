// Set BIO_TEST_DATABASE_URL only for an isolated DB with this branch's schema.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as leads } from "../../app/api/bio-pages/[id]/leads/route";
import {
  GET as read,
  DELETE as remove,
  PUT as update,
} from "../../app/api/bio-pages/[id]/route";
import { POST as create, GET as index } from "../../app/api/bio-pages/route";
import {
  GET as click,
  POST as signup,
} from "../../app/bio/[handle]/[blockId]/route";
import { getPublicBio } from "../../lib/bio/public";
import { prisma } from "../../lib/prisma";

const { limit } = vi.hoisted(() => {
  if (process.env.BIO_TEST_DATABASE_URL)
    process.env.DATABASE_URL = process.env.BIO_TEST_DATABASE_URL;
  return { limit: vi.fn() };
});
vi.mock("server-only", () => ({}));
vi.mock("../../lib/upstash", () => ({ ratelimit: () => ({ limit }) }));
vi.mock("../../lib/auth", () => ({
  withWorkspace:
    (handler, options) =>
    async (req, { projectId, id, permissions, token }) => {
      if (
        permissions &&
        !options.requiredPermissions.every((p) => permissions.includes(p))
      )
        return new Response(null, { status: 403 });
      const workspace = await prisma.project.findUniqueOrThrow({
        where: { id: projectId },
      });
      return handler({
        req,
        workspace,
        params: { id },
        token,
        headers: new Headers(),
        searchParams: Object.fromEntries(new URL(req.url).searchParams),
      });
    },
}));

describe.skipIf(!process.env.BIO_TEST_DATABASE_URL)(
  "bio page routes with Prisma",
  () => {
    let projectId, other, domainId, host, draft;
    beforeEach(async () => {
      limit.mockResolvedValue({ success: true });
      projectId = randomUUID();
      other = randomUUID();
      domainId = randomUUID();
      host = `${domainId}.test`;
      await prisma.project.createMany({
        data: [projectId, other].map((id) => ({
          id,
          slug: id,
          name: id,
          plan: "pro",
          billingCycleStart: 1,
        })),
      });
      await prisma.domain.create({
        data: { id: domainId, slug: host, projectId, verified: true },
      });
      draft = {
        name: "Luna Studio",
        domainId,
        handle: "Luna",
        bio: "Prints & workshops",
        theme: "Iris",
        rounded: true,
        published: true,
        blocks: [
          { type: "HEADER", title: "This week", url: null },
          {
            type: "LINK",
            title: "New prints",
            url: "https://example.org/shop",
          },
          {
            type: "SOCIAL",
            title: "My profile",
            url: "https://example.org/social",
          },
          { type: "LEAD", title: "Studio updates", url: null },
        ],
      };
    });
    afterEach(async () => {
      await prisma.project.deleteMany({
        where: { id: { in: [projectId, other] } },
      });
    });

    async function manage(route, { id, body, params = "", ...options } = {}) {
      const req = new Request(`https://app.test/api/bio-pages${params}`, {
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
      });
      const res = await route(req, { projectId, id, ...options });
      return res.status === 204 || res.status === 403 ? res.status : res.json();
    }
    async function publish(body = draft) {
      return manage(create, { body });
    }
    const view = () => getPublicBio(new Headers({ host }), "luna");
    function visit(
      blockId,
      {
        email,
        domain = host,
        method = email ? "POST" : "GET",
        headers = {},
        query = "",
      } = {},
    ) {
      const req = new Request(`https://${domain}/@luna/${blockId}${query}`, {
        method,
        headers: {
          host: domain,
          "user-agent": "Mozilla/5.0",
          "content-type": "application/json",
          ...headers,
        },
        body: email ? JSON.stringify({ email }) : undefined,
      });
      return (method === "POST" ? signup : click)(req, {
        params: Promise.resolve({ handle: "luna", blockId }),
      });
    }

    it("saves drafts without a domain and publishes ordered blocks on the verified host", async () => {
      const { id, version } = await publish({
        ...draft,
        published: false,
        domainId: null,
      });
      expect(await view()).toBeNull();
      const saved = await manage(update, { id, body: { ...draft, version } });
      expect(saved.version).toBe(2);
      expect(await view()).toMatchObject({
        name: draft.name,
        handle: "luna",
        theme: "Iris",
        blocks: draft.blocks.map(({ type, title }) => ({ type, title })),
      });
      expect(await manage(index)).toMatchObject({
        pages: [{ id, published: true }],
        domains: [{ id: domainId, slug: host }],
      });
      expect(await manage(index, { projectId: other })).toEqual({
        pages: [],
        domains: [],
      });
      await expect(publish()).rejects.toMatchObject({ code: "conflict" });
      await expect(
        manage(update, { id, body: { ...draft, version } }),
      ).rejects.toMatchObject({ code: "conflict" });
      await manage(update, {
        id,
        body: { ...draft, version: 2, published: false },
      });
      expect(await view()).toBeNull();
    });

    it("rejects unavailable domains, cross-workspace mutations, forged blocks and restricted sessions", async () => {
      await expect(
        manage(create, { projectId: other, body: draft }),
      ).rejects.toMatchObject({ code: "bad_request" });
      expect(
        await manage(create, { body: draft, permissions: ["links.read"] }),
      ).toBe(403);
      const { id, version, blocks } = await publish();
      await expect(
        manage(read, { id, projectId: other }),
      ).rejects.toMatchObject({ code: "not_found" });
      await expect(
        manage(update, {
          id,
          projectId: other,
          body: { ...draft, domainId: null, published: false, version },
        }),
      ).rejects.toMatchObject({ code: "not_found" });
      await expect(
        manage(remove, { id, projectId: other, params: "?version=1" }),
      ).rejects.toMatchObject({ code: "conflict" });
      await expect(
        manage(leads, { id, projectId: other }),
      ).rejects.toMatchObject({ code: "not_found" });
      expect(
        await manage(leads, {
          id,
          permissions: ["links.read", "customers.read"],
        }),
      ).toBe(403);
      await expect(manage(leads, { id, token: {} })).rejects.toMatchObject({
        code: "forbidden",
      });
      const second = await publish({ ...draft, handle: "another" });
      for (const blockId of [second.blocks[1].id, blocks[0].id]) {
        await expect(
          manage(update, {
            id,
            body: {
              ...draft,
              version,
              name: "Changed",
              blocks: [{ ...draft.blocks[1], id: blockId }],
            },
          }),
        ).rejects.toMatchObject({ code: "bad_request" });
      }
      expect(await manage(read, { id })).toMatchObject({
        version,
        name: draft.name,
      });
      await prisma.domain.update({
        where: { id: domainId },
        data: { verified: false },
      });
      await expect(
        publish({ ...draft, handle: "third" }),
      ).rejects.toMatchObject({ code: "bad_request" });
    });

    it("tracks only visitor redirects to saved URLs and preserves metrics through reordering", async () => {
      const { id, blocks, version } = await publish();
      const link = blocks[1].id;
      const res = await visit(link, { query: "?url=https://other.test" });
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(draft.blocks[1].url);
      expect(res.headers.get("cache-control")).toContain("no-store");
      for (const options of [
        { method: "HEAD" },
        { query: "?bot=1" },
        { query: "?dub-no-track=1" },
        { headers: { purpose: "prefetch" } },
      ]) {
        expect((await visit(link, options)).status).toBe(302);
      }
      expect((await visit(blocks[0].id)).status).toBe(404);
      expect((await visit(link, { domain: "wrong.test" })).status).toBe(404);
      await Promise.all([visit(blocks[2].id), visit(blocks[2].id)]);
      const ordered = [2, 1, 0].map((i) => ({
        ...draft.blocks[i],
        id: blocks[i].id,
      }));
      const edited = await manage(update, {
        id,
        body: { ...draft, blocks: ordered, version },
      });
      expect(edited.blocks.map((b) => [b.id, b.clicks])).toEqual([
        [blocks[2].id, 2],
        [link, 1],
        [blocks[0].id, 0],
      ]);
      expect(
        (await visit(blocks[3].id, { email: "test@example.org" })).status,
      ).toBe(404);
    });

    it("isolates old owners and disables pages, redirects and signups after loss of entitlement", async () => {
      const { id, blocks } = await publish();
      const checkHidden = async () => {
        expect(await view()).toBeNull();
        expect((await visit(blocks[1].id)).status).toBe(404);
        expect(
          (await visit(blocks[3].id, { email: "test@example.org" })).status,
        ).toBe(404);
      };
      for (const data of [
        { verified: false },
        { archived: true },
        { projectId: other },
      ]) {
        await prisma.domain.update({ where: { id: domainId }, data });
        await checkHidden();
        await prisma.domain.update({
          where: { id: domainId },
          data: { verified: true, archived: false, projectId },
        });
      }
      for (const data of [
        { plan: "free" },
        { plan: "pro", disabledAt: new Date() },
      ]) {
        await prisma.project.update({ where: { id: projectId }, data });
        await checkHidden();
        await expect(manage(read, { id })).rejects.toMatchObject({
          code: "forbidden",
        });
      }
    });

    it("rate limits and deduplicates signups, retains them across edits and deletes them with the page", async () => {
      const { id, version, blocks } = await publish();
      const email = "Reader@Example.org";
      const form = blocks[3].id;
      expect((await visit(blocks[1].id, { email })).status).toBe(404);
      expect((await visit(form, { email: "invalid" })).status).toBe(422);
      expect(
        (
          await visit(form, {
            email,
            headers: { origin: "https://other.test" },
          })
        ).status,
      ).toBe(403);
      limit.mockResolvedValueOnce({ success: false });
      expect((await visit(form, { email })).status).toBe(429);
      const responses = await Promise.all([
        visit(form, { email }),
        visit(form, { email: email.toLowerCase() }),
      ]);
      expect(responses.map((r) => r.status)).toEqual([204, 204]);
      const page = await manage(read, { id });
      expect(page._count.leads).toBe(1);
      expect(page.blocks[3].clicks).toBe(1);
      expect(JSON.stringify(page)).not.toContain(email.toLowerCase());
      expect(await view()).not.toHaveProperty("leads");
      await manage(update, {
        id,
        body: { ...draft, version, blocks: draft.blocks.slice(0, 2) },
      });
      expect(await manage(leads, { id })).toMatchObject({
        hasMore: false,
        leads: [{ email: email.toLowerCase(), blockLabel: "Studio updates" }],
      });
      expect(await manage(remove, { id, params: "?version=2" })).toBe(204);
      expect(await prisma.bioLead.count({ where: { pageId: id } })).toBe(0);
      expect(await prisma.bioBlock.count({ where: { pageId: id } })).toBe(0);
    });
  },
);
