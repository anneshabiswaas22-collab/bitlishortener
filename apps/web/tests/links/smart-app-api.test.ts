import { processLink } from "@/lib/api/links/process-link";
import {
  createLinkBodySchema,
  updateLinkBodySchema,
} from "@/lib/zod/schemas/links";
import { expect, it, vi } from "vitest";

const domain = "go.example.com";
const url = "https://www.instagram.com/creator/";
vi.mock("@/lib/prisma", () => ({
  prisma: {
    domain: {
      findMany: async () => [{ slug: "go.example.com", primary: true }],
    },
  },
}));
vi.mock("@/lib/folder/permissions", () => ({}));
vi.mock("@/lib/planetscale", () => ({}));
vi.mock("@/lib/storage", () => ({}));
vi.mock("@/lib/api/links/malicious-link-check", () => ({}));
vi.mock("@/lib/api/links/utils", () => ({}));

function save(
  plan: string | undefined,
  destination: string,
  smartAppOpen: boolean,
) {
  return processLink({
    payload: createLinkBodySchema.parse({
      domain,
      key: "creator",
      url: destination,
      smartAppOpen,
    }),
    workspace: plan ? { id: "ws_test", plan, users: [] } : undefined,
    skipKeyChecks: true,
  });
}

it.each(["free", undefined, "unknown"])(
  "rejects enabling Smart App Open for %s",
  async (plan) => {
    expect(await save(plan, url, true)).toMatchObject({ code: "forbidden" });
  },
);

it.each(["pro", "business", "agency", "enterprise"])(
  "preserves an enabled link for %s",
  async (plan) => {
    expect(await save(plan, url, true)).toMatchObject({
      error: null,
      link: { smartAppOpen: true, url, domain },
    });
  },
);

it("requires a supported destination when enabled", async () => {
  expect(await save("pro", "https://example.org", true)).toMatchObject({
    code: "unprocessable_entity",
  });
});

it("allows a downgraded workspace to turn off the feature", async () => {
  expect(await save("free", "https://example.org/", false)).toMatchObject({
    error: null,
    link: { smartAppOpen: false },
  });
});

it("keeps partial edits distinct from opting out", () => {
  expect(updateLinkBodySchema.parse({})).not.toHaveProperty("smartAppOpen");
  expect(updateLinkBodySchema.parse({ smartAppOpen: false })).toHaveProperty(
    "smartAppOpen",
    false,
  );
  expect(
    updateLinkBodySchema.safeParse({ smartAppOpen: "false" }).success,
  ).toBe(false);
});
