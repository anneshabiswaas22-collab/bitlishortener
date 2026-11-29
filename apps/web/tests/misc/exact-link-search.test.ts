import { encodeKeyIfCaseSensitive } from "@/lib/api/links/case-sensitivity";
import { getLinksForWorkspace } from "@/lib/api/links/get-links-for-workspace";
import { getLinksQuerySchemaExtended } from "@/lib/zod/schemas/links";
import { beforeEach, expect, it, vi } from "vitest";

const { findMany } = vi.hoisted(() => ({
  findMany: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: { link: { findMany } },
}));

beforeEach(() => {
  findMany.mockReset();
  findMany.mockResolvedValue([]);
});

async function searchLinks(search: string, searchMode: "exact" | "fuzzy") {
  await getLinksForWorkspace({
    ...getLinksQuerySchemaExtended.parse({ search, searchMode }),
    workspaceId: "workspace",
  });
}

it("normalizes a copied short link with an HTTP scheme and tracking parameters", async () => {
  await searchLinks(
    "http://example.com/offer/?source=newsletter#details",
    "exact",
  );

  expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
    shortLink: { startsWith: "https://example.com/offer" },
  });
});

it("encodes only the case-sensitive short link key", async () => {
  const domain = "dub-internal-test.com";
  const key = "dub";
  const storedKey = encodeKeyIfCaseSensitive({ domain, key });

  await searchLinks(`https://${domain}/${key}`, "exact");

  expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
    shortLink: { startsWith: `https://${domain}/${storedKey}` },
  });
});

it("matches a percent-encoded Unicode key to its stored representation", async () => {
  await searchLinks("https://example.com/caf%C3%A9", "exact");

  expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
    shortLink: { startsWith: "https://example.com/xn--caf-dma" },
  });
});

it("restricts a bare short-link URL to its exact hostname", async () => {
  await searchLinks("https://example.com", "exact");

  expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
    domain: "example.com",
  });
});

it("keeps plain key prefix and fuzzy searches intact", async () => {
  await searchLinks("offer", "exact");
  await searchLinks("offer", "fuzzy");

  expect(findMany.mock.calls[0][0].where.AND).toContainEqual({
    key: { startsWith: "offer" },
  });
  expect(findMany.mock.calls[1][0].where.AND).toContainEqual({
    OR: [{ shortLink: { contains: "offer" } }, { url: { contains: "offer" } }],
  });
});
