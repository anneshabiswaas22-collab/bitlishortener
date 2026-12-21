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
  TenantAdaptiveRateLimiter,
  TenantCircuitBreaker,
} from "../shared/resilience";
import {
  createR29Batch8Repositories,
  type R29Batch8PrismaClientLike,
  type R29Batch8Repositories,
} from "./prisma-repositories";

export interface R29Batch8Runtime {
  authStore: AuthLookupStore;
  repos: R29Batch8Repositories;
  signingSecret: string;
  circuitBreaker: TenantCircuitBreaker;
  rateLimiter: TenantAdaptiveRateLimiter;
}

let cachedBatch8Runtime: R29Batch8Runtime | null = null;

export function getR29Batch8Runtime(
  overrides?: Partial<R29Batch8Runtime>,
): R29Batch8Runtime {
  if (overrides && Object.keys(overrides).length > 0) {
    if (
      overrides.authStore &&
      overrides.repos &&
      overrides.signingSecret &&
      overrides.circuitBreaker &&
      overrides.rateLimiter
    ) {
      return {
        authStore: overrides.authStore,
        repos: overrides.repos,
        signingSecret: overrides.signingSecret,
        circuitBreaker: overrides.circuitBreaker,
        rateLimiter: overrides.rateLimiter,
      };
    }
    const base = cachedBatch8Runtime ?? createDefaultBatch8Runtime();
    return {
      authStore: overrides.authStore ?? base.authStore,
      repos: overrides.repos ?? base.repos,
      signingSecret: overrides.signingSecret ?? base.signingSecret,
      circuitBreaker: overrides.circuitBreaker ?? base.circuitBreaker,
      rateLimiter: overrides.rateLimiter ?? base.rateLimiter,
    };
  }
  if (!cachedBatch8Runtime) {
    cachedBatch8Runtime = createDefaultBatch8Runtime();
  }
  return cachedBatch8Runtime;
}

function createDefaultBatch8Runtime(): R29Batch8Runtime {
  const prismaClient = prisma as unknown as PrismaAuthClientLike &
    R29Batch8PrismaClientLike;
  return {
    authStore: createPrismaAuthLookupStore(prismaClient, async () => {
      const session = await getSession();
      if (!session?.user?.id) {
        return null;
      }
      return { user: { id: session.user.id, email: session.user.email } };
    }),
    repos: createR29Batch8Repositories(prismaClient),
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

export function extractBatch8TenantId(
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

export async function authorizeBatch8Request(params: {
  req: Request;
  requestedTenantId: string;
  requiredAction: PermissionAction;
  requiredScope?: string;
  runtime: R29Batch8Runtime;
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
          headers: { "Content-Type": "application/json", ...guard.headers },
        },
      ),
    };
  }

  const rateResult = params.runtime.rateLimiter.consume(
    guard.principal.tenantId,
  );
  if (!rateResult.allowed) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "Tenant rate limit exceeded.",
            retryAfterSeconds: rateResult.retryAfterSeconds,
          },
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Retry-After": String(rateResult.retryAfterSeconds),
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
            code: "CIRCUIT_OPEN",
            message:
              "Tenant circuit breaker is open; serving degraded fallback.",
          },
          degraded: true,
        }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        },
      ),
    };
  }

  return { ok: true, principal: guard.principal };
}
