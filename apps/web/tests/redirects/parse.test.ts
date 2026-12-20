import { parse } from "@/lib/middleware/utils/parse";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

describe("parse redirect request domains", () => {
  it.each([
    ["WWW.Example.com", "example.com"],
    ["www2.example.com", "www2.example.com"],
    ["wwwbrand.example.com", "wwwbrand.example.com"],
  ])("resolves %s as %s", (host, domain) => {
    const req = new NextRequest(`https://${host}/short`, {
      headers: { host },
    });

    expect(parse(req)).toMatchObject({
      domain,
      shortLink: `https://${domain}/short`,
    });
  });
});
