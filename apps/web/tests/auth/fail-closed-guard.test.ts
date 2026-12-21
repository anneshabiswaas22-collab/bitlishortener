import { describe, expect, it } from "vitest";
import {
  authenticateAndAuthorizeRequest,
  createPrismaAuthLookupStore,
  getValidatedSigningSecret,
  sha256Hex,
  signPayloadHmacSha256,
  verifyPayloadHmacSha256,
  type AuthLookupStore,
} from "../../lib/auth/fail-closed-guard";

function createTestStore(): AuthLookupStore {
  const validRestrictedHash = sha256Hex("dub_rt_valid_token_123456");
  const expiredRestrictedHash = sha256Hex("dub_rt_expired_token_123456");
  const viewerTokenHash = sha256Hex("dub_api_viewer_token_123456");

  return {
    async findRestrictedTokenByHash(hashedKey) {
      if (hashedKey === validRestrictedHash) {
        return {
          id: "rt_1",
          userId: "usr_owner_1",
          projectId: "proj_alpha",
          hashedKey,
          scopes: "links.write domains.read",
          expires: new Date("2030-01-01T00:00:00Z"),
        };
      }
      if (hashedKey === expiredRestrictedHash) {
        return {
          id: "rt_expired",
          userId: "usr_owner_1",
          projectId: "proj_alpha",
          hashedKey,
          scopes: "links.write",
          expires: new Date("2020-01-01T00:00:00Z"),
        };
      }
      return null;
    },
    async findApiTokenByHash(hashedKey) {
      if (hashedKey === viewerTokenHash) {
        return {
          id: "tok_viewer",
          userId: "usr_viewer_1",
          hashedKey,
          expires: null,
        };
      }
      return null;
    },
    async findMembership(userId, projectId) {
      if (userId === "usr_owner_1" && projectId === "proj_alpha") {
        return { userId, projectId, role: "owner" };
      }
      if (userId === "usr_viewer_1" && projectId === "proj_alpha") {
        return { userId, projectId, role: "viewer" };
      }
      return null;
    },
    async getSession() {
      return null;
    },
  };
}

describe("fail-closed-guard", () => {
  it("authenticates a valid restricted Bearer token for its own workspace", async () => {
    const res = await authenticateAndAuthorizeRequest({
      headers: new Headers({
        authorization: "Bearer dub_rt_valid_token_123456",
      }),
      requestedTenantId: "proj_alpha",
      requiredAction: "write",
      requiredScope: "links.write",
      store: createTestStore(),
      now: new Date("2026-12-18T12:00:00Z"),
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.principal.actorId).toBe("usr_owner_1");
      expect(res.principal.tenantId).toBe("proj_alpha");
      expect(res.principal.roles).toEqual(["owner"]);
      expect(res.principal.authMethod).toBe("restricted_token");
    }
  });

  it("rejects missing credentials with 401 and Cache-Control: no-store", async () => {
    const res = await authenticateAndAuthorizeRequest({
      headers: new Headers(),
      requestedTenantId: "proj_alpha",
      requiredAction: "read",
      store: createTestStore(),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(401);
      expect(res.code).toBe("MISSING_CREDENTIALS");
      expect(res.headers["Cache-Control"]).toBe("no-store");
    }
  });

  it("rejects spoofable identity/role headers with 401 even if Bearer token is valid", async () => {
    for (const header of [
      "x-tenant-id",
      "x-actor-id",
      "x-actor-roles",
      "x-actor-permissions",
    ]) {
      const res = await authenticateAndAuthorizeRequest({
        headers: new Headers({
          authorization: "Bearer dub_rt_valid_token_123456",
          [header]: "spoofed_value",
        }),
        requestedTenantId: "proj_alpha",
        requiredAction: "read",
        store: createTestStore(),
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe(401);
        expect(res.code).toBe("SPOOFED_IDENTITY_HEADER");
        expect(res.headers["Cache-Control"]).toBe("no-store");
      }
    }
  });

  it("rejects cross-tenant access with 403", async () => {
    const res = await authenticateAndAuthorizeRequest({
      headers: new Headers({
        authorization: "Bearer dub_rt_valid_token_123456",
      }),
      requestedTenantId: "proj_beta",
      requiredAction: "read",
      store: createTestStore(),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.code).toBe("CROSS_TENANT_ACCESS");
    }
  });

  it("rejects viewer role attempting write action with 403", async () => {
    const res = await authenticateAndAuthorizeRequest({
      headers: new Headers({
        authorization: "Bearer dub_api_viewer_token_123456",
      }),
      requestedTenantId: "proj_alpha",
      requiredAction: "write",
      store: createTestStore(),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.code).toBe("INSUFFICIENT_ROLE");
    }
  });

  it("rejects expired tokens with 401", async () => {
    const res = await authenticateAndAuthorizeRequest({
      headers: new Headers({
        authorization: "Bearer dub_rt_expired_token_123456",
      }),
      requestedTenantId: "proj_alpha",
      requiredAction: "read",
      store: createTestStore(),
      now: new Date("2026-12-18T12:00:00Z"),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(401);
      expect(res.code).toBe("EXPIRED_TOKEN");
    }
  });

  it("validates signing secret strength and verifies HMAC-SHA256 signatures with timingSafeEqual", () => {
    expect(() => getValidatedSigningSecret({})).toThrow();
    expect(() =>
      getValidatedSigningSecret({ BITLISHORTENER_SIGNING_SECRET: "short" }),
    ).toThrow();

    const secret = getValidatedSigningSecret({
      BITLISHORTENER_SIGNING_SECRET:
        "0123456789abcdef0123456789abcdef0123456789abcdef",
    });
    const sig = signPayloadHmacSha256("tenant:proj_alpha:v1", secret);
    expect(verifyPayloadHmacSha256("tenant:proj_alpha:v1", sig, secret)).toBe(
      true,
    );
    expect(verifyPayloadHmacSha256("tenant:proj_alpha:v2", sig, secret)).toBe(
      false,
    );
    expect(verifyPayloadHmacSha256("tenant:proj_alpha:v1", "bad", secret)).toBe(
      false,
    );
  });

  it("wires createPrismaAuthLookupStore directly to Prisma client delegates", async () => {
    const calls: string[] = [];
    const store = createPrismaAuthLookupStore(
      {
        restrictedToken: {
          async findUnique(args) {
            calls.push(`rt:${args.where.hashedKey.slice(0, 8)}`);
            return null;
          },
        },
        token: {
          async findUnique(args) {
            calls.push(`tok:${args.where.hashedKey.slice(0, 8)}`);
            return null;
          },
        },
        projectUsers: {
          async findUnique(args) {
            calls.push(
              `mem:${args.where.userId_projectId.userId}:${args.where.userId_projectId.projectId}`,
            );
            return {
              userId: args.where.userId_projectId.userId,
              projectId: args.where.userId_projectId.projectId,
              role: "owner",
            };
          },
        },
      },
      async () => ({ user: { id: "usr_sess_1" } }),
    );

    const res = await authenticateAndAuthorizeRequest({
      headers: new Headers(),
      requestedTenantId: "proj_gamma",
      requiredAction: "admin",
      store,
    });

    expect(res.ok).toBe(true);
    expect(calls).toEqual(["mem:usr_sess_1:proj_gamma"]);
  });
});
