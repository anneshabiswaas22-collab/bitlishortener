import { describe, expect, it } from "vitest";
import { bioHost, bioRoute } from "../../lib/bio/handle";
import {
  bioSchema,
  destination,
  leadSchema,
  updateSchema,
} from "../../lib/bio/schema";
import { getPlanCapabilities } from "../../lib/plan-capabilities";

describe("bio page validation", () => {
  const link = {
    id: "block1",
    type: "LINK",
    title: "Shop",
    url: "https://example.org/shop",
  };
  const page = {
    handle: "  My-Studio_2 ",
    name: "Ravi",
    domainId: "domain1",
    published: true,
    bio: "Prints",
    theme: "Clay",
    rounded: true,
    blocks: [link],
  };
  it("reserves exact @handle paths without changing normal short links", () => {
    expect(bioRoute("@My-Studio_2")).toBe("/bio/my-studio_2");
    expect(bioRoute("@My-Studio_2/c123")).toBe("/bio/my-studio_2/c123");
    for (const key of [
      "shop",
      "my/@store",
      "@../x",
      "@",
      "@/shop",
      "@shop//a",
      "@shop/c123/foo",
      "@x/../",
      "@x?y",
      "@x.d",
      "@" + "a".repeat(41),
    ]) {
      expect(bioRoute(key)).toBeNull();
    }
    expect(
      bioHost(
        new Headers({
          host: "WWW.Creator.TEST:8888",
          "x-forwarded-host": "other.test",
        }),
      ),
    ).toBe("creator.test");
  });
  it("limits access to supported paid plans", () => {
    for (const plan of [undefined, "free", "unknown"])
      expect(getPlanCapabilities(plan).canPublishBioPages).toBe(false);
    for (const plan of [
      "pro",
      "business",
      "business plus",
      "business max",
      "business extra",
      "advanced",
      "agency",
      "enterprise",
    ])
      expect(getPlanCapabilities(plan).canPublishBioPages).toBe(true);
  });
  it("keeps identity, order and counters server controlled", () => {
    expect(bioSchema.parse(page).handle).toBe("my-studio_2");
    expect(updateSchema.safeParse(page).success).toBe(false);
    for (const extra of [
      { projectId: "other" },
      { theme: "url(unsafe)" },
      { blocks: [link, link] },
      { blocks: [{ ...link, clicks: 999 }] },
      { blocks: [{ ...link, position: 0 }] },
      { blocks: [{ ...link, type: "LEAD" }] },
      { blocks: [{ ...link, url: null }] },
      { domainId: null },
      { blocks: [] },
    ]) {
      expect(bioSchema.safeParse({ ...page, ...extra }).success).toBe(false);
    }
    expect(
      bioSchema.safeParse({
        ...page,
        published: false,
        domainId: null,
        blocks: [],
      }).success,
    ).toBe(true);
  });
  it("canonicalizes HTTP(S) destinations and rejects unsafe schemes and credentials", () => {
    expect(destination.parse("https://example.org/a b")).toBe(
      "https://example.org/a%20b",
    );
    for (const url of [
      "//example.org",
      "javascript:alert(1)",
      "data:text/html,Hi",
      "https://person:pass@example.org",
      "file:///etc",
      "http://",
      "https:relative",
    ]) {
      expect(destination.safeParse(url).success).toBe(false);
    }
  });
  it("normalizes signup addresses and rejects unsolicited data", () => {
    expect(leadSchema.parse({ email: " A@EXAMPLE.COM " })).toEqual({
      email: "a@example.com",
    });
    expect(leadSchema.safeParse({ email: "not an email" }).success).toBe(false);
    expect(
      leadSchema.safeParse({ email: "a@example.com", pageId: "another" })
        .success,
    ).toBe(false);
  });
});
