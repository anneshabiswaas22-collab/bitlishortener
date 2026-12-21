import {
  authenticateAndAuthorizeRequest,
  createPrismaAuthLookupStore,
  getValidatedSigningSecret,
  type AuthLookupStore,
  type AuthenticatedPrincipal,
  type PermissionAction,
  type PrismaAuthClientLike,
} from "@/lib/auth/fail-closed-guard";
import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import {
  createR29Batch1Repositories,
  type R29Batch1PrismaClientLike,
  type R29Batch1Repositories,
} from "./prisma-repositories";
import { TenantAdaptiveRateLimiter, TenantCircuitBreaker } from "./resilience";

export interface R29Batch1Runtime {
  authStore: AuthLookupStore;
  repos: R29Batch1Repositories;
  signingSecret: string;
  circuitBreaker: TenantCircuitBreaker;
  rateLimiter: TenantAdaptiveRateLimiter;
}

let cachedRuntime: R29Batch1Runtime | null = null;

export function getR29Batch1Runtime(
  overrides?: Partial<R29Batch1Runtime>,
): R29Batch1Runtime {
  if (overrides && Object.keys(overrides).length > 0) {
    const base = cachedRuntime ?? createDefaultRuntime();
    return {
      authStore: overrides.authStore ?? base.authStore,
      repos: overrides.repos ?? base.repos,
      signingSecret: overrides.signingSecret ?? base.signingSecret,
      circuitBreaker: overrides.circuitBreaker ?? base.circuitBreaker,
      rateLimiter: overrides.rateLimiter ?? base.rateLimiter,
    };
  }

  if (!cachedRuntime) {
    cachedRuntime = createDefaultRuntime();
  }
  return cachedRuntime;
}

function createDefaultRuntime(): R29Batch1Runtime {
  const prismaClient = prisma as unknown as PrismaAuthClientLike &
    R29Batch1PrismaClientLike;
  return {
    authStore: createPrismaAuthLookupStore(prismaClient, async () => {
      const session = await getSession();
      if (!session?.user?.id) {
        return null;
      }
      return { user: { id: session.user.id, email: session.user.email } };
    }),
    repos: createR29Batch1Repositories(prismaClient),
    signingSecret: getValidatedSigningSecret(),
    circuitBreaker: new TenantCircuitBreaker({
      failureThreshold: 5,
      windowMs: 30_000,
      cooldownMs: 30_000,
    }),
    rateLimiter: new TenantAdaptiveRateLimiter({
      capacity: 60,
      refillPerSecond: 2,
    }),
  };
}

export function extractRequestedTenantId(
  req: Request,
  bodyTenantId?: string,
): string {
  const url = new URL(req.url);
  const queryWorkspace =
    url.searchParams.get("workspaceId") ||
    url.searchParams.get("tenantId") ||
    "";
  return (bodyTenantId || queryWorkspace).trim();
}

export async function authorizeR29Request(params: {
  req: Request;
  requestedTenantId: string;
  requiredAction: PermissionAction;
  requiredScope?: string;
  runtime: R29Batch1Runtime;
}): Promise<
  | { ok: true; principal: AuthenticatedPrincipal }
  | { ok: false; response: Response }
> {
  const guard = await authenticateAndAuthorizeRequest({
    headers: params.req.headers,
    requestedTenantId: params.requestedTenantId,
    requiredAction: params.requiredAction,
    requiredScope: params.requiredScope,
    store: params.runtime.authStore,
  });

  if (!guard.ok) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: { code: guard.code, message: guard.message },
        }),
        {
          status: guard.status,
          headers: {
            "Content-Type": "application/json",
            ...guard.headers,
          },
        },
      ),
    };
  }

  const rateDecision = params.runtime.rateLimiter.consume(
    guard.principal.tenantId,
  );
  if (!rateDecision.allowed) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Tenant adaptive rate limit exceeded.",
          },
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(rateDecision.retryAfterSeconds),
            "Cache-Control": "no-store",
          },
        },
      ),
    };
  }

  if (!params.runtime.circuitBreaker.canExecute(guard.principal.tenantId)) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: {
            code: "CIRCUIT_BREAKER_OPEN",
            message: "Tenant circuit breaker is open due to recent failures.",
          },
        }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "30",
            "Cache-Control": "no-store",
          },
        },
      ),
    };
  }

  return { ok: true, principal: guard.principal };
}
