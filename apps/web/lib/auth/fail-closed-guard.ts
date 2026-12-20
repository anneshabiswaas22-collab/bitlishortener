import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type WorkspaceRole = "owner" | "member" | "viewer" | "billing";

export type PermissionAction = "read" | "write" | "admin";

export interface AuthenticatedPrincipal {
  actorId: string;
  tenantId: string;
  roles: WorkspaceRole[];
  scopes: string[];
  authMethod: "restricted_token" | "api_token" | "session";
}

export interface RestrictedTokenRecord {
  id: string;
  userId: string;
  projectId: string;
  hashedKey: string;
  scopes: string | null;
  expires: Date | null;
}

export interface ApiTokenRecord {
  id: string;
  userId: string;
  hashedKey: string;
  expires: Date | null;
}

export interface MembershipRecord {
  userId: string;
  projectId: string;
  role: WorkspaceRole;
}

export interface SessionRecord {
  user: {
    id: string;
    email?: string | null;
  };
}

export interface AuthLookupStore {
  findRestrictedTokenByHash(
    hashedKey: string,
  ): Promise<RestrictedTokenRecord | null>;
  findApiTokenByHash(hashedKey: string): Promise<ApiTokenRecord | null>;
  findMembership(
    userId: string,
    projectId: string,
  ): Promise<MembershipRecord | null>;
  getSession(): Promise<SessionRecord | null>;
}

export interface GuardSuccess {
  ok: true;
  principal: AuthenticatedPrincipal;
}

export interface GuardFailure {
  ok: false;
  status: 401 | 403;
  code:
    | "SPOOFED_IDENTITY_HEADER"
    | "MISSING_CREDENTIALS"
    | "INVALID_CREDENTIALS"
    | "EXPIRED_TOKEN"
    | "CROSS_TENANT_ACCESS"
    | "INSUFFICIENT_ROLE";
  message: string;
  headers: Record<string, string>;
}

export type GuardResult = GuardSuccess | GuardFailure;

const SPOOFABLE_HEADERS = [
  "x-tenant-id",
  "x-actor-id",
  "x-actor-roles",
  "x-actor-permissions",
] as const;

const ROLE_PERMISSION_MATRIX: Record<WorkspaceRole, PermissionAction[]> = {
  owner: ["read", "write", "admin"],
  member: ["read", "write"],
  viewer: ["read"],
  billing: ["read"],
};

const NO_STORE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function getValidatedSigningSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const candidate =
    env.BITLISHORTENER_SIGNING_SECRET || env.NEXTAUTH_SECRET || "";
  if (candidate.length < 32) {
    throw new Error(
      "Missing or weak signing secret: set BITLISHORTENER_SIGNING_SECRET or NEXTAUTH_SECRET (>= 32 bytes).",
    );
  }
  return candidate;
}

export function signPayloadHmacSha256(payload: string, secret: string): string {
  if (secret.length < 32) {
    throw new Error("Signing secret must be at least 32 characters.");
  }
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

export function verifyPayloadHmacSha256(
  payload: string,
  signatureHex: string,
  secret: string,
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(signatureHex)) {
    return false;
  }
  const expected = signPayloadHmacSha256(payload, secret);
  const actualBuf = Buffer.from(signatureHex.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

function deny(
  status: 401 | 403,
  code: GuardFailure["code"],
  message: string,
): GuardFailure {
  return {
    ok: false,
    status,
    code,
    message,
    headers: { ...NO_STORE_HEADERS },
  };
}

function hasRequiredPermission(
  roles: WorkspaceRole[],
  requiredAction: PermissionAction,
  scopes: string[],
  requiredScope?: string,
): boolean {
  if (!roles || roles.length === 0) {
    return false;
  }
  const roleAllowed = roles.some((role) =>
    (ROLE_PERMISSION_MATRIX[role] || []).includes(requiredAction),
  );
  if (!roleAllowed) {
    return false;
  }
  if (requiredScope && scopes.length > 0 && !scopes.includes("*")) {
    return scopes.includes(requiredScope);
  }
  return true;
}

export async function authenticateAndAuthorizeRequest(params: {
  headers: Headers;
  requestedTenantId: string;
  requiredAction: PermissionAction;
  requiredScope?: string;
  store: AuthLookupStore;
  now?: Date;
}): Promise<GuardResult> {
  const {
    headers,
    requestedTenantId,
    requiredAction,
    requiredScope,
    store,
    now = new Date(),
  } = params;

  for (const forbiddenHeader of SPOOFABLE_HEADERS) {
    const val = headers.get(forbiddenHeader);
    if (val !== null && val.trim() !== "") {
      return deny(
        401,
        "SPOOFED_IDENTITY_HEADER",
        `Spoofable identity/role header "${forbiddenHeader}" is strictly prohibited.`,
      );
    }
  }

  const normalizedRequestedTenant = requestedTenantId.trim();
  if (!normalizedRequestedTenant) {
    return deny(403, "CROSS_TENANT_ACCESS", "Missing target workspace/tenant.");
  }

  const authorization = headers.get("authorization");
  if (authorization !== null) {
    if (!authorization.startsWith("Bearer ")) {
      return deny(
        401,
        "INVALID_CREDENTIALS",
        "Authorization header must use Bearer scheme.",
      );
    }
    const rawToken = authorization.slice("Bearer ".length).trim();
    if (!rawToken) {
      return deny(401, "MISSING_CREDENTIALS", "Bearer token is empty.");
    }

    const hashedKey = sha256Hex(rawToken);
    const restricted = await store.findRestrictedTokenByHash(hashedKey);
    if (restricted) {
      if (restricted.expires && restricted.expires.getTime() <= now.getTime()) {
        return deny(401, "EXPIRED_TOKEN", "API token has expired.");
      }
      if (restricted.projectId !== normalizedRequestedTenant) {
        return deny(
          403,
          "CROSS_TENANT_ACCESS",
          "Token is not authorized for the requested workspace.",
        );
      }
      const membership = await store.findMembership(
        restricted.userId,
        restricted.projectId,
      );
      if (!membership) {
        return deny(
          403,
          "INSUFFICIENT_ROLE",
          "Token owner has no active workspace role.",
        );
      }
      const scopes = (restricted.scopes || "")
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (
        !hasRequiredPermission(
          [membership.role],
          requiredAction,
          scopes,
          requiredScope,
        )
      ) {
        return deny(
          403,
          "INSUFFICIENT_ROLE",
          `Role "${membership.role}" or token scopes insufficient for "${requiredAction}".`,
        );
      }

      return {
        ok: true,
        principal: {
          actorId: restricted.userId,
          tenantId: restricted.projectId,
          roles: [membership.role],
          scopes,
          authMethod: "restricted_token",
        },
      };
    }

    const apiToken = await store.findApiTokenByHash(hashedKey);
    if (!apiToken) {
      return deny(401, "INVALID_CREDENTIALS", "Invalid API token.");
    }
    if (apiToken.expires && apiToken.expires.getTime() <= now.getTime()) {
      return deny(401, "EXPIRED_TOKEN", "API token has expired.");
    }
    const membership = await store.findMembership(
      apiToken.userId,
      normalizedRequestedTenant,
    );
    if (!membership) {
      return deny(
        403,
        "CROSS_TENANT_ACCESS",
        "User is not a member of the requested workspace.",
      );
    }
    if (!hasRequiredPermission([membership.role], requiredAction, ["*"])) {
      return deny(
        403,
        "INSUFFICIENT_ROLE",
        `Role "${membership.role}" cannot perform "${requiredAction}".`,
      );
    }

    return {
      ok: true,
      principal: {
        actorId: apiToken.userId,
        tenantId: normalizedRequestedTenant,
        roles: [membership.role],
        scopes: ["*"],
        authMethod: "api_token",
      },
    };
  }

  const session = await store.getSession();
  if (!session?.user?.id) {
    return deny(
      401,
      "MISSING_CREDENTIALS",
      "Authentication required via Bearer token or verified session.",
    );
  }

  const membership = await store.findMembership(
    session.user.id,
    normalizedRequestedTenant,
  );
  if (!membership) {
    return deny(
      403,
      "CROSS_TENANT_ACCESS",
      "Session user is not a member of the requested workspace.",
    );
  }

  if (!hasRequiredPermission([membership.role], requiredAction, ["*"])) {
    return deny(
      403,
      "INSUFFICIENT_ROLE",
      `Role "${membership.role}" cannot perform "${requiredAction}".`,
    );
  }

  return {
    ok: true,
    principal: {
      actorId: session.user.id,
      tenantId: normalizedRequestedTenant,
      roles: [membership.role],
      scopes: ["*"],
      authMethod: "session",
    },
  };
}

export interface PrismaAuthClientLike {
  restrictedToken: {
    findUnique(args: {
      where: { hashedKey: string };
      select: {
        id: true;
        userId: true;
        projectId: true;
        hashedKey: true;
        scopes: true;
        expires: true;
      };
    }): Promise<RestrictedTokenRecord | null>;
  };
  token: {
    findUnique(args: {
      where: { hashedKey: string };
      select: {
        id: true;
        userId: true;
        hashedKey: true;
        expires: true;
      };
    }): Promise<ApiTokenRecord | null>;
  };
  projectUsers: {
    findUnique(args: {
      where: { userId_projectId: { userId: string; projectId: string } };
      select: {
        userId: true;
        projectId: true;
        role: true;
      };
    }): Promise<MembershipRecord | null>;
  };
}

export function createPrismaAuthLookupStore(
  prismaClient: PrismaAuthClientLike,
  resolveSession: () => Promise<SessionRecord | null>,
): AuthLookupStore {
  return {
    findRestrictedTokenByHash: (hashedKey) =>
      prismaClient.restrictedToken.findUnique({
        where: { hashedKey },
        select: {
          id: true,
          userId: true,
          projectId: true,
          hashedKey: true,
          scopes: true,
          expires: true,
        },
      }),
    findApiTokenByHash: (hashedKey) =>
      prismaClient.token.findUnique({
        where: { hashedKey },
        select: {
          id: true,
          userId: true,
          hashedKey: true,
          expires: true,
        },
      }),
    findMembership: (userId, projectId) =>
      prismaClient.projectUsers.findUnique({
        where: { userId_projectId: { userId, projectId } },
        select: {
          userId: true,
          projectId: true,
          role: true,
        },
      }),
    getSession: resolveSession,
  };
}
