import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { POST } from "../../app/api/link-templates/route";

const auth = vi.hoisted(() => ({ plan: "pro", permissions: [] as string[] }));

// Inject the authenticated workspace at the route boundary. No payment or database credentials needed.
vi.mock("@/lib/auth", () => ({
  withWorkspace: (handler, options) => {
    auth.permissions = options.requiredPermissions;
    return (req) =>
      handler({ req, workspace: { plan: auth.plan }, headers: {} });
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/upstash", () => ({}));
vi.mock("@/lib/axiom/server", () => ({ logger: {} }));

function generate(plan: string, input: unknown) {
  auth.plan = plan;
  return POST(
    new NextRequest(
      "https://app.example.com/api/link-templates?workspaceId=ws_1",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
    { params: Promise.resolve({}) },
  );
}

it("requires link write permission and returns a destination to the paid link editor", async () => {
  const response = await generate("pro", {
    kind: "google-review",
    place: "ChIJ-1234",
  });
  expect(auth.permissions).toEqual(["links.write"]);
  expect(response.status).toBe(200);
  const { url } = await response.json();
  expect(new URL(url).searchParams.get("placeid")).toBe("ChIJ-1234");
});

it("denies the generation endpoint on free workspaces", async () => {
  await expect(
    generate("free", { kind: "whatsapp", phone: "+919876543210" }),
  ).rejects.toMatchObject({ code: "forbidden" });
});

it("validates template fields at the API boundary", async () => {
  await expect(
    generate("business", { kind: "upi", payee: "Cafe", vpa: "" }),
  ).rejects.toMatchObject({ name: "ZodError" });
});
