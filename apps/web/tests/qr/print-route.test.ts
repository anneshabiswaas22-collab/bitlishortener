import { defaultPrintDesign } from "@/lib/qr/print-design";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/qr/print/route";

const { lookup, access, render, context, config } = vi.hoisted(() => ({
  lookup: vi.fn(),
  access: vi.fn(),
  render: vi.fn(),
  context: {
    workspace: { id: "ws_8", plan: "pro" },
    session: { user: { id: "user_8" } },
  },
  config: { requiredPermissions: [] as string[] },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  withWorkspace: (handler, options) => {
    Object.assign(config, options);
    return (req: Request) =>
      handler({
        ...context,
        req,
        headers: new Headers({ "x-request-id": "test" }),
      });
  },
}));
vi.mock("@/lib/api/links/get-link-or-throw", () => ({
  getLinkOrThrow: lookup,
}));
vi.mock("@/lib/folder/permissions", () => ({ verifyFolderAccess: access }));
vi.mock("@/lib/qr/print-export", () => ({ exportPrintLabel: render }));
vi.mock("@/lib/api/utils", () => ({
  parseRequestBody: (req: Request) => req.json(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  context.workspace.plan = "pro";
  lookup.mockResolvedValue({
    domain: "go.example",
    key: "offer",
    folderId: "folder_1",
    url: "https://shop.example/current",
  });
  render.mockResolvedValue({
    bytes: Buffer.from("label"),
    type: "image/svg+xml",
  });
});

function submit(patch: Record<string, unknown> = {}) {
  return POST(
    new Request("https://app.example/api/qr/print", {
      method: "POST",
      body: JSON.stringify({
        domain: "go.example",
        key: "offer",
        design: defaultPrintDesign,
        format: "svg",
        ...patch,
      }),
    }) as any,
    {} as any,
  );
}

it.each(["free", "unrecognized"])(
  "denies exports on %s before spending renderer time",
  async (plan) => {
    context.workspace.plan = plan;
    await expect(submit()).rejects.toThrow(/requires Pro/);
    expect(lookup).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  },
);

it.each(["pro", "business plus", "enterprise"])(
  "authorizes the folder and exports the saved short link for %s",
  async (plan) => {
    context.workspace.plan = plan;
    const res = await submit();
    expect(config.requiredPermissions).toEqual(["links.read"]);
    expect(lookup).toHaveBeenCalledWith({
      workspaceId: "ws_8",
      domain: "go.example",
      key: "offer",
    });
    expect(access).toHaveBeenCalledWith({
      workspace: context.workspace,
      userId: "user_8",
      folderId: "folder_1",
      requiredPermission: "folders.read",
    });
    expect(render).toHaveBeenCalledWith(
      "https://go.example/offer",
      defaultPrintDesign,
      "svg",
    );
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.text()).toBe("label");
  },
);

it("stops export when the folder is private", async () => {
  access.mockRejectedValue(new Error("Access denied"));
  await expect(submit()).rejects.toThrow("Access denied");
  expect(render).not.toHaveBeenCalled();
});
it("stops export when the link belongs to another workspace", async () => {
  lookup.mockRejectedValue(new Error("Wrong workspace"));
  await expect(submit()).rejects.toThrow("Wrong workspace");
  expect(render).not.toHaveBeenCalled();
});
it("rejects malformed request designs before loading a link", async () => {
  await expect(
    submit({ design: { ...defaultPrintDesign, ink: "white" } }),
  ).rejects.toThrow();
  expect(lookup).not.toHaveBeenCalled();
});
