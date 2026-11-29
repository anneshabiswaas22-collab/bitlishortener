import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { PATCH } from "../../app/api/links/[linkId]/route";

const { findTags, getLinkOrThrow, updateLink } = vi.hoisted(() => ({
  findTags: vi.fn(),
  getLinkOrThrow: vi.fn(),
  updateLink: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/links", async () => ({
  ...(await import("@/lib/api/links/utils/transform-link")),
  processLink: vi.fn(),
  updateLink,
}));
vi.mock("@/lib/api/links/get-link-or-throw", () => ({ getLinkOrThrow }));
vi.mock("@/lib/api/utils", () => ({
  parseRequestBody: (req: Request) => req.json(),
}));
vi.mock("@/lib/auth", () => ({
  withWorkspace:
    (handler: (context: unknown) => unknown) => (req: NextRequest) =>
      handler({
        req,
        headers: new Headers(),
        workspace: { id: "workspace" },
        params: { linkId: "link" },
        session: { user: { id: "user" } },
      }),
}));
vi.mock("@/lib/folder/permissions", () => ({ verifyFolderAccess: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { tag: { findMany: findTags } } }));
vi.mock("@/lib/webhook/publish", () => ({ sendWorkspaceWebhook: vi.fn() }));

it("returns the enriched link without updating when the input is unchanged", async () => {
  const shortLink = "https://dub-internal-test.com/CaseSensitive";
  const tag = { id: "tag", name: "Example", color: "red" };

  getLinkOrThrow.mockResolvedValue({
    id: "link",
    domain: "dub-internal-test.com",
    key: "CaseSensitive",
    shortLink,
    projectId: "workspace",
    expiresAt: null,
    geo: null,
    folderId: null,
    archived: false,
    saleAmount: 0,
  });
  findTags.mockResolvedValue([tag]);

  const response = await PATCH(
    new NextRequest("https://example.com/api/links/link", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: false }),
    }),
    { params: Promise.resolve({ linkId: "link" }) },
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    id: "link",
    key: "CaseSensitive",
    shortLink,
    qrCode: `https://api.dub.co/qr?url=${shortLink}?qr=1`,
    workspaceId: "ws_workspace",
    tags: [tag],
    tagId: tag.id,
  });
  expect(updateLink).not.toHaveBeenCalled();
});
