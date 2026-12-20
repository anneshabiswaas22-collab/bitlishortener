import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  authorizeR29Request,
  extractRequestedTenantId,
  getR29Batch1Runtime,
} from "@/lib/r29/shared/composition-root";
import type { SessionBootstrapResponse } from "@/src/api/typed_client";

interface WebWorkspaceSessionRow {
  id: string;
  tenantId: string;
  actorId: string;
  webShellProfile: string;
  keyboardShortcutMapJson: unknown;
  featureFlagsJson: unknown;
  expiresAt: Date;
}

interface WebWorkspaceSessionDelegate {
  findFirst(args: {
    where: {
      tenantId: string;
      actorId: string;
      expiresAt?: { gt: Date };
    };
    orderBy?: { updatedAt: "desc" };
  }): Promise<WebWorkspaceSessionRow | null>;
  create(args: {
    data: {
      tenantId: string;
      actorId: string;
      webShellProfile: string;
      keyboardShortcutMapJson: Record<string, string>;
      featureFlagsJson: Record<string, boolean>;
      expiresAt: Date;
    };
  }): Promise<WebWorkspaceSessionRow>;
  update(args: {
    where: { id: string };
    data: {
      webShellProfile: string;
      keyboardShortcutMapJson: Record<string, string>;
      featureFlagsJson: Record<string, boolean>;
      expiresAt: Date;
    };
  }): Promise<WebWorkspaceSessionRow>;
}

interface PrismaWithWebShellSessions {
  bitlishortenerWebWorkspaceSessionsF38?: WebWorkspaceSessionDelegate;
  bitlishortener_web_workspace_sessions_f38?: WebWorkspaceSessionDelegate;
}

const DEFAULT_WEB_SHELL_PROFILE = "standard";

const DEFAULT_KEYBOARD_SHORTCUT_MAP: Record<string, string> = {
  commandPalette: "mod+k",
  createLink: "c",
  searchLinks: "/",
  toggleSidebar: "mod+b",
};

const DEFAULT_FEATURE_FLAGS: Record<string, boolean> = {
  r29TypedApiClient: true,
  r29CommandPalette: true,
  r29SessionBootstrap: true,
};

const DEFAULT_SESSION_TTL_SECONDS = 3600;

const BootstrapPostSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  workspaceId: z.string().trim().min(1).optional(),
  webShellProfile: z.string().trim().min(1).max(64).optional(),
  keyboardShortcutMap: z.record(z.string(), z.string()).optional(),
  featureFlags: z.record(z.string(), z.boolean()).optional(),
  ttlSeconds: z.number().int().min(60).max(86_400).optional(),
});

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9._:-]{1,128}$/.test(incoming)) {
    return incoming;
  }
  return randomUUID();
}

function getSessionDelegate(): WebWorkspaceSessionDelegate | null {
  const candidate = prisma as unknown as PrismaWithWebShellSessions;
  return (
    candidate.bitlishortenerWebWorkspaceSessionsF38 ??
    candidate.bitlishortener_web_workspace_sessions_f38 ??
    null
  );
}

function toStringRecord(
  value: unknown,
  fallback: Record<string, string>,
): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...fallback };
  }
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string") {
      result[k] = v;
    }
  }
  return Object.keys(result).length > 0 ? result : { ...fallback };
}

function toBooleanRecord(
  value: unknown,
  fallback: Record<string, boolean>,
): Record<string, boolean> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...fallback };
  }
  const result: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "boolean") {
      result[k] = v;
    }
  }
  return Object.keys(result).length > 0 ? result : { ...fallback };
}

function buildResponseHeaders(correlationId: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "X-Correlation-Id": correlationId,
  };
}

function attachCorrelationHeader(
  response: Response,
  correlationId: string,
): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Correlation-Id", correlationId);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function derivePermissionsFromRoles(
  roles: string[],
  scopes: string[],
): string[] {
  const permissionSet = new Set<string>();
  for (const role of roles) {
    if (role === "owner") {
      permissionSet.add("read");
      permissionSet.add("write");
      permissionSet.add("admin");
    } else if (role === "member") {
      permissionSet.add("read");
      permissionSet.add("write");
    } else {
      permissionSet.add("read");
    }
  }
  for (const scope of scopes) {
    if (scope && scope !== "*") {
      permissionSet.add(scope);
    }
  }
  return Array.from(permissionSet);
}

function buildBootstrapPayload(params: {
  correlationId: string;
  sessionId: string;
  tenantId: string;
  actorId: string;
  roles: string[];
  scopes: string[];
  webShellProfile: string;
  keyboardShortcutMap: Record<string, string>;
  featureFlags: Record<string, boolean>;
  expiresAt: Date;
}): SessionBootstrapResponse {
  return {
    ok: true,
    correlationId: params.correlationId,
    session: {
      sessionId: params.sessionId,
      tenantId: params.tenantId,
      actorId: params.actorId,
      roles: params.roles,
      permissions: derivePermissionsFromRoles(params.roles, params.scopes),
      webShellProfile: params.webShellProfile,
      keyboardShortcutMap: params.keyboardShortcutMap,
      featureFlags: params.featureFlags,
      expiresAt: params.expiresAt.toISOString(),
    },
  };
}

export async function GET(request: Request): Promise<Response> {
  const correlationId = resolveCorrelationId(request);
  const runtime = getR29Batch1Runtime();
  const requestedTenantId = extractRequestedTenantId(request);

  const auth = await authorizeR29Request({
    req: request,
    requestedTenantId,
    requiredAction: "read",
    runtime,
  });

  if (!auth.ok) {
    return attachCorrelationHeader(auth.response, correlationId);
  }

  const now = new Date();
  const delegate = getSessionDelegate();

  try {
    let sessionRow: WebWorkspaceSessionRow | null = null;
    if (delegate) {
      sessionRow = await delegate.findFirst({
        where: {
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
          expiresAt: { gt: now },
        },
        orderBy: { updatedAt: "desc" },
      });

      if (!sessionRow) {
        const expiresAt = new Date(
          now.getTime() + DEFAULT_SESSION_TTL_SECONDS * 1000,
        );
        sessionRow = await delegate.create({
          data: {
            tenantId: auth.principal.tenantId,
            actorId: auth.principal.actorId,
            webShellProfile: DEFAULT_WEB_SHELL_PROFILE,
            keyboardShortcutMapJson: DEFAULT_KEYBOARD_SHORTCUT_MAP,
            featureFlagsJson: DEFAULT_FEATURE_FLAGS,
            expiresAt,
          },
        });
      }
    }

    const fallbackExpiresAt = new Date(
      now.getTime() + DEFAULT_SESSION_TTL_SECONDS * 1000,
    );
    const body = buildBootstrapPayload({
      correlationId,
      sessionId: sessionRow?.id ?? randomUUID(),
      tenantId: auth.principal.tenantId,
      actorId: auth.principal.actorId,
      roles: auth.principal.roles,
      scopes: auth.principal.scopes,
      webShellProfile: sessionRow?.webShellProfile ?? DEFAULT_WEB_SHELL_PROFILE,
      keyboardShortcutMap: sessionRow
        ? toStringRecord(
            sessionRow.keyboardShortcutMapJson,
            DEFAULT_KEYBOARD_SHORTCUT_MAP,
          )
        : { ...DEFAULT_KEYBOARD_SHORTCUT_MAP },
      featureFlags: sessionRow
        ? toBooleanRecord(sessionRow.featureFlagsJson, DEFAULT_FEATURE_FLAGS)
        : { ...DEFAULT_FEATURE_FLAGS },
      expiresAt: sessionRow?.expiresAt ?? fallbackExpiresAt,
    });

    runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: buildResponseHeaders(correlationId),
    });
  } catch (error) {
    runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
    return new Response(
      JSON.stringify({
        error: {
          code: "SESSION_BOOTSTRAP_FAILED",
          message:
            error instanceof Error
              ? error.message
              : "Failed to load web workspace session.",
          correlationId,
        },
      }),
      {
        status: 500,
        headers: buildResponseHeaders(correlationId),
      },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const correlationId = resolveCorrelationId(request);

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    if (text.trim() !== "") {
      rawBody = JSON.parse(text);
    }
  } catch {
    return new Response(
      JSON.stringify({
        error: {
          code: "INVALID_JSON",
          message: "Request body must be valid JSON.",
          correlationId,
        },
      }),
      {
        status: 400,
        headers: buildResponseHeaders(correlationId),
      },
    );
  }

  const parsed = BootstrapPostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return new Response(
      JSON.stringify({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid session bootstrap payload.",
          issues: parsed.error.issues,
          correlationId,
        },
      }),
      {
        status: 400,
        headers: buildResponseHeaders(correlationId),
      },
    );
  }

  const runtime = getR29Batch1Runtime();
  const bodyTenantId = parsed.data.tenantId ?? parsed.data.workspaceId;
  const requestedTenantId = extractRequestedTenantId(request, bodyTenantId);

  const auth = await authorizeR29Request({
    req: request,
    requestedTenantId,
    requiredAction: "write",
    runtime,
  });

  if (!auth.ok) {
    return attachCorrelationHeader(auth.response, correlationId);
  }

  const now = new Date();
  const ttlSeconds = parsed.data.ttlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const webShellProfile =
    parsed.data.webShellProfile ?? DEFAULT_WEB_SHELL_PROFILE;
  const keyboardShortcutMap = parsed.data.keyboardShortcutMap ?? {
    ...DEFAULT_KEYBOARD_SHORTCUT_MAP,
  };
  const featureFlags = parsed.data.featureFlags ?? {
    ...DEFAULT_FEATURE_FLAGS,
  };

  const delegate = getSessionDelegate();

  try {
    let sessionId: string;
    if (delegate) {
      const existing = await delegate.findFirst({
        where: {
          tenantId: auth.principal.tenantId,
          actorId: auth.principal.actorId,
        },
        orderBy: { updatedAt: "desc" },
      });

      const saved = existing
        ? await delegate.update({
            where: { id: existing.id },
            data: {
              webShellProfile,
              keyboardShortcutMapJson: keyboardShortcutMap,
              featureFlagsJson: featureFlags,
              expiresAt,
            },
          })
        : await delegate.create({
            data: {
              tenantId: auth.principal.tenantId,
              actorId: auth.principal.actorId,
              webShellProfile,
              keyboardShortcutMapJson: keyboardShortcutMap,
              featureFlagsJson: featureFlags,
              expiresAt,
            },
          });

      sessionId = saved.id;
    } else {
      sessionId = randomUUID();
    }

    const body = buildBootstrapPayload({
      correlationId,
      sessionId,
      tenantId: auth.principal.tenantId,
      actorId: auth.principal.actorId,
      roles: auth.principal.roles,
      scopes: auth.principal.scopes,
      webShellProfile,
      keyboardShortcutMap,
      featureFlags,
      expiresAt,
    });

    runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: buildResponseHeaders(correlationId),
    });
  } catch (error) {
    runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
    return new Response(
      JSON.stringify({
        error: {
          code: "SESSION_BOOTSTRAP_REFRESH_FAILED",
          message:
            error instanceof Error
              ? error.message
              : "Failed to refresh web workspace session.",
          correlationId,
        },
      }),
      {
        status: 500,
        headers: buildResponseHeaders(correlationId),
      },
    );
  }
}
