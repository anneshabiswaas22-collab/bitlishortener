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
  buildSes2DegradedEnvelope,
  TenantAdaptiveRateLimiter,
  TenantCircuitBreaker,
} from "../shared/resilience";
import {
  createR29Batch11Repositories,
  type R29Batch11PrismaClientLike,
  type R29Batch11Repositories,
} from "./prisma-repositories";

export interface R29Batch11Runtime {
  authStore: AuthLookupStore;
  repos: R29Batch11Repositories;
  signingSecret: string;
  circuitBreaker: TenantCircuitBreaker;
  rateLimiter: TenantAdaptiveRateLimiter;
}

let cachedBatch11Runtime: R29Batch11Runtime | null = null;

export function getR29Batch11Runtime(
  overrides?: Partial<R29Batch11Runtime>,
): R29Batch11Runtime {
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
    const base = cachedBatch11Runtime ?? createDefaultBatch11Runtime();
    return {
      authStore: overrides.authStore ?? base.authStore,
      repos: overrides.repos ?? base.repos,
      signingSecret: overrides.signingSecret ?? base.signingSecret,
      circuitBreaker: overrides.circuitBreaker ?? base.circuitBreaker,
      rateLimiter: overrides.rateLimiter ?? base.rateLimiter,
    };
  }
  if (!cachedBatch11Runtime) {
    cachedBatch11Runtime = createDefaultBatch11Runtime();
  }
  return cachedBatch11Runtime;
}

function createDefaultBatch11Runtime(): R29Batch11Runtime {
  const prismaClient = prisma as unknown as PrismaAuthClientLike &
    R29Batch11PrismaClientLike;
  return {
    authStore: createPrismaAuthLookupStore(prismaClient, async () => {
      const session = await getSession();
      if (!session?.user?.id) {
        return null;
      }
      return { user: { id: session.user.id, email: session.user.email } };
    }),
    repos: createR29Batch11Repositories(prismaClient),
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

export function extractBatch11TenantId(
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

export async function authorizeBatch11Request(params: {
  req: Request;
  requestedTenantId: string;
  requiredAction: PermissionAction;
  requiredScope?: string;
  runtime: R29Batch11Runtime;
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
            "Retry-After": String(rateResult.retryAfterSeconds),
          },
        },
      ),
    };
  }

  if (!params.runtime.circuitBreaker.canExecute(guard.principal.tenantId)) {
    const envelope = buildSes2DegradedEnvelope({
      service: "r29-batch11-conversion-commerce",
      message: "Tenant circuit breaker is open.",
      retryable: true,
      degradedFallbackUsed: true,
    });
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          ...envelope,
          error: { code: envelope.code, message: envelope.message },
        }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "X-Correlation-Id": envelope.correlation_id,
          },
        },
      ),
    };
  }

  return { ok: true, principal: guard.principal };
}
