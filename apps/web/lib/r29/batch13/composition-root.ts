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
  createR29Batch13Repositories,
  type R29Batch13PrismaClientLike,
  type R29Batch13Repositories,
} from "./prisma-repositories";

export interface R29Batch13Runtime {
  authStore: AuthLookupStore;
  repos: R29Batch13Repositories;
  signingSecret: string;
  circuitBreaker: TenantCircuitBreaker;
  rateLimiter: TenantAdaptiveRateLimiter;
}

let cachedBatch13Runtime: R29Batch13Runtime | null = null;

export function getR29Batch13Runtime(
  overrides?: Partial<R29Batch13Runtime>,
): R29Batch13Runtime {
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
    const base = cachedBatch13Runtime ?? createDefaultBatch13Runtime();
    return {
      authStore: overrides.authStore ?? base.authStore,
      repos: overrides.repos ?? base.repos,
      signingSecret: overrides.signingSecret ?? base.signingSecret,
      circuitBreaker: overrides.circuitBreaker ?? base.circuitBreaker,
      rateLimiter: overrides.rateLimiter ?? base.rateLimiter,
    };
  }
  if (!cachedBatch13Runtime) {
    cachedBatch13Runtime = createDefaultBatch13Runtime();
  }
  return cachedBatch13Runtime;
}

function createDefaultBatch13Runtime(): R29Batch13Runtime {
  const prismaClient = prisma as unknown as PrismaAuthClientLike &
    R29Batch13PrismaClientLike;
  return {
    authStore: createPrismaAuthLookupStore(prismaClient, async () => {
      const session = await getSession();
      if (!session?.user?.id) {
        return null;
      }
      return { user: { id: session.user.id, email: session.user.email } };
    }),
    repos: createR29Batch13Repositories(prismaClient),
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

export function extractBatch13TenantId(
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

export async function authorizeBatch13Request(params: {
  req: Request;
  requestedTenantId: string;
  requiredAction: PermissionAction;
  requiredScope?: string;
  runtime: R29Batch13Runtime;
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
      service: "r29-batch13-lifecycle-governance",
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
