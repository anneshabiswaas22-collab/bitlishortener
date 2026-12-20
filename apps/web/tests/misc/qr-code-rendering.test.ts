import { NextRequest } from "next/server";
import React from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "../../app/api/qr/route";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/lib/api/utils", () => ({ ratelimitOrThrow: vi.fn() }));
vi.mock("@/lib/planetscale", () => ({
  getShortLinkViaEdge: vi.fn().mockResolvedValue({ projectId: "workspace" }),
  getWorkspaceViaEdge: vi.fn().mockResolvedValue({ plan: "pro" }),
}));
vi.mock("@/lib/planetscale/get-domain-via-edge", () => ({
  getDomainViaEdge: vi.fn(),
}));

function qrRequest(params: Record<string, string>) {
  const query = new URLSearchParams({
    url: "https://example.com/short",
    hideLogo: "true",
    ...params,
  });
  return new NextRequest(`http://localhost/api/qr?${query}`);
}

describe("QR code responses", () => {
  beforeAll(() => {
    vi.stubGlobal("React", React);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("returns a transparent SVG with the requested dimensions", async () => {
    const response = await GET(
      qrRequest({ format: "svg", size: "192", margin: "0" }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    const body = await response.text();
    expect(body).toContain('height="192" width="192"');
    expect(body.match(/<path /g)).toHaveLength(1);
    expect(body).toMatch(/<path fill="#000000" d="[^"]+"/);
  });

  it("renders PNG bytes with the requested dimensions", async () => {
    const response = await GET(qrRequest({ format: "png", size: "192" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
    expect(body.readUInt32BE(16)).toBe(192);
    expect(body.readUInt32BE(20)).toBe(192);
  });

  it("returns a validation error for a zero-sized image", async () => {
    const response = await GET(qrRequest({ size: "0" }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: "unprocessable_entity" },
    });
  });
});
