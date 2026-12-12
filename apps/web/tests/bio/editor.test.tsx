// @vitest-environment happy-dom
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SavedPage } from "../../lib/bio/schema";
import { BioAnalytics } from "../../ui/bio/analytics";
import { BioDashboard } from "../../ui/bio/dashboard";
import { BioEditor, makeDraft } from "../../ui/bio/editor";
import { BioProfile } from "../../ui/bio/profile";

const { workspace } = vi.hoisted(() => ({
  workspace: { slug: "studio", id: "ws_1", role: "owner", plan: "free" },
}));
vi.mock("@/lib/swr/use-workspace", () => ({ default: () => workspace }));
vi.mock("@dub/utils", () => ({ fetcher: vi.fn() }));

const domains = [{ id: "site", slug: "example.org" }];
const page: SavedPage = {
  name: "Studio",
  domainId: "site",
  handle: "ravi",
  bio: "Prints",
  theme: "Forest",
  rounded: true,
  published: true,
  id: "page",
  version: 1,
  _count: { leads: 3 },
  blocks: [
    {
      id: "a",
      type: "LINK",
      title: "Offers",
      url: "https://example.org/offers",
      clicks: 7,
    },
    {
      id: "b",
      type: "SOCIAL",
      title: "Socials",
      url: "https://example.org/follow",
      clicks: 11,
    },
    { id: "c", type: "LEAD", title: "Newsletter", url: null, clicks: 3 },
  ],
};
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function Editor() {
  const [draft, setDraft] = useState(() => makeDraft(page, domains));
  return (
    <BioEditor
      draft={draft}
      onChange={setDraft}
      domains={domains}
      slug="studio"
    />
  );
}
it("edits and reorders cards without exposing tracking links in the live preview", async () => {
  await act(async () => root.render(<Editor />));
  const titles = () =>
    Array.from(host.querySelectorAll("aside a")).map(
      (link) => link.textContent,
    );
  expect(titles()).toEqual(["Offers", "Socials"]);
  expect(host.querySelector("aside a[href]")).toBeNull();
  expect(host.querySelector<HTMLInputElement>("aside input")?.disabled).toBe(
    true,
  );
  expect(host.querySelectorAll('[title="Drag to reorder"]')).toHaveLength(3);
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Move block 2 up"]')!
      .click(),
  );
  expect(titles()).toEqual(["Socials", "Offers"]);
  const input = host.querySelector<HTMLInputElement>(
    '[aria-label="Link title"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "New prints");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(titles()).toEqual(["Socials", "New prints"]);
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Clay"]')!.click(),
  );
  expect(
    host.querySelector('[aria-label="Clay"]')?.getAttribute("aria-pressed"),
  ).toBe("true");
  const add = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Heading",
  )!;
  await act(async () => add.click());
  expect(host.querySelector("aside h2")?.textContent).toBe("Heading");
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Remove block 4"]')!
      .click(),
  );
  expect(host.querySelector("aside h2")).toBeNull();
});
it("uses the public host for links and submits a signup to its own block", async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  await act(async () => root.render(<BioProfile page={page} />));
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/@ravi/a");
  host.querySelector("input")!.value = "reader@example.org";
  await act(async () => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(send).toHaveBeenCalledWith(
    "/@ravi/c",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ email: "reader@example.org" }),
    }),
  );
  expect(host.textContent).toContain("Thanks for signing up!");
});
it("shows the upgrade path for free workspaces", async () => {
  await act(async () => root.render(<BioDashboard />));
  expect(host.querySelector("a")?.getAttribute("href")).toBe(
    "/studio/settings/billing/upgrade",
  );
  expect(host.querySelector("input")).toBeNull();
});
it("keeps signup totals separate from link clicks and addresses hidden for viewers", async () => {
  await act(async () =>
    root.render(<BioAnalytics page={page} refresh={() => {}} />),
  );
  expect(host.textContent).toContain("Link clicks18");
  expect(host.textContent).toContain("Offers7 clicks");
  expect(host.textContent).toContain("Socials11 clicks");
  expect(host.textContent).toContain("Newsletter3 signups");
  expect(host.textContent).not.toContain("View signups");
});

it("labels a single click and signup in the singular", async () => {
  const single = {
    ...page,
    _count: { leads: 1 },
    blocks: page.blocks.map((block) => ({ ...block, clicks: 1 })),
  };
  await act(async () =>
    root.render(<BioAnalytics page={single} refresh={() => {}} />),
  );
  expect(host.textContent).toContain("Offers1 click");
  expect(host.textContent).toContain("Newsletter1 signup");
  expect(host.textContent).not.toMatch(/1 (clicks|signups)/);
});
