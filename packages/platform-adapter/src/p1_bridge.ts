import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  CloudEventsEmitter,
  type CloudEvent10,
  type EmitCloudEventParams,
} from "./cloudevents_emitter";
import {
  P1FallbackGuard,
  type FallbackExecutionResult,
  type Ses2ProviderErrorEnvelope,
} from "./fallback_guard";

export const SDK_VERSION = "1.0.0";

export interface P1BootstrapContext {
  tenantId: string;
  actorId: string;
  roles: string[];
  expiresAt: string;
  oidcTokenHash: string;
  sdkVersion: string;
  degradedMode: boolean;
}

export interface PlatformAdapterOptions {
  signingSecret: string;
  issuer?: string;
  p1BaseUrl?: string;
  transport?: (event: CloudEvent10) => Promise<void>;
  nowMs?: () => number;
}

export class P1BootstrapAuthError extends Error {
  readonly code: string;

  constructor(message: string, code: string = "P1_BOOTSTRAP_AUTH_FAILED") {
    super(message);
    this.name = "P1BootstrapAuthError";
    this.code = code;
  }
}

interface JwtHeader {
  alg?: unknown;
  typ?: unknown;
}

interface JwtClaims {
  iss?: unknown;
  sub?: unknown;
  tenant_id?: unknown;
  tenantId?: unknown;
  roles?: unknown;
  exp?: unknown;
  nbf?: unknown;
}

function decodeBase64UrlJson<T>(segment: string, label: string): T {
  try {
    const raw = Buffer.from(segment, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new P1BootstrapAuthError(
        `Invalid OIDC ${label}: expected JSON object`,
      );
    }
    return parsed as T;
  } catch (error: unknown) {
    if (error instanceof P1BootstrapAuthError) {
      throw error;
    }
    throw new P1BootstrapAuthError(`Malformed OIDC ${label}`);
  }
}

function verifyAndParseOidcToken(
  oidcToken: string,
  options: PlatformAdapterOptions,
): P1BootstrapContext {
  if (
    !oidcToken ||
    typeof oidcToken !== "string" ||
    oidcToken.trim().length === 0
  ) {
    throw new P1BootstrapAuthError("Missing OIDC token", "P1_TOKEN_MISSING");
  }
  if (!options.signingSecret || options.signingSecret.length === 0) {
    throw new P1BootstrapAuthError(
      "Missing signingSecret for OIDC verification",
      "P1_SECRET_MISSING",
    );
  }

  const parts = oidcToken.trim().split(".");
  if (parts.length !== 3) {
    throw new P1BootstrapAuthError(
      "Invalid OIDC JWT format",
      "P1_TOKEN_MALFORMED",
    );
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new P1BootstrapAuthError(
      "Empty segment in OIDC JWT",
      "P1_TOKEN_MALFORMED",
    );
  }

  const header = decodeBase64UrlJson<JwtHeader>(headerB64, "header");
  if (header.alg !== "HS256") {
    throw new P1BootstrapAuthError(
      "Unsupported OIDC signing algorithm",
      "P1_TOKEN_INVALID_ALG",
    );
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = createHmac("sha256", options.signingSecret)
    .update(signingInput, "utf8")
    .digest();
  const actualSig = Buffer.from(signatureB64, "base64url");

  if (
    actualSig.length !== expectedSig.length ||
    !timingSafeEqual(actualSig, expectedSig)
  ) {
    throw new P1BootstrapAuthError(
      "Invalid OIDC token signature",
      "P1_TOKEN_INVALID_SIGNATURE",
    );
  }

  const claims = decodeBase64UrlJson<JwtClaims>(payloadB64, "payload");
  const nowSec = Math.floor(
    (options.nowMs ? options.nowMs() : Date.now()) / 1000,
  );

  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) {
    throw new P1BootstrapAuthError(
      "OIDC token missing numeric exp claim",
      "P1_TOKEN_INVALID_EXP",
    );
  }
  if (claims.exp <= nowSec) {
    throw new P1BootstrapAuthError(
      "OIDC token has expired",
      "P1_TOKEN_EXPIRED",
    );
  }
  if (typeof claims.nbf === "number" && claims.nbf > nowSec) {
    throw new P1BootstrapAuthError(
      "OIDC token is not yet valid",
      "P1_TOKEN_NOT_YET_VALID",
    );
  }

  if (options.issuer !== undefined && claims.iss !== options.issuer) {
    throw new P1BootstrapAuthError(
      "OIDC token issuer mismatch",
      "P1_TOKEN_INVALID_ISSUER",
    );
  }

  const rawTenant = claims.tenant_id ?? claims.tenantId;
  if (typeof rawTenant !== "string" || rawTenant.trim().length === 0) {
    throw new P1BootstrapAuthError(
      "OIDC token missing tenant_id claim",
      "P1_TOKEN_MISSING_TENANT",
    );
  }
  if (typeof claims.sub !== "string" || claims.sub.trim().length === 0) {
    throw new P1BootstrapAuthError(
      "OIDC token missing sub claim",
      "P1_TOKEN_MISSING_SUBJECT",
    );
  }

  const roles: string[] = [];
  if (Array.isArray(claims.roles)) {
    for (const role of claims.roles) {
      if (typeof role === "string" && role.length > 0) {
        roles.push(role);
      }
    }
  }

  const oidcTokenHash = createHash("sha256")
    .update(oidcToken.trim(), "utf8")
    .digest("hex");

  const context: P1BootstrapContext = {
    tenantId: rawTenant,
    actorId: claims.sub,
    roles: Object.freeze(roles) as unknown as string[],
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    oidcTokenHash,
    sdkVersion: SDK_VERSION,
    degradedMode: false,
  };

  return Object.freeze(context);
}

export class PlatformAdapter {
  readonly context: Readonly<P1BootstrapContext>;
  readonly emitter: CloudEventsEmitter;
  readonly fallbackGuard: P1FallbackGuard;

  private constructor(
    context: Readonly<P1BootstrapContext>,
    emitter: CloudEventsEmitter,
    fallbackGuard: P1FallbackGuard,
  ) {
    this.context = context;
    this.emitter = emitter;
    this.fallbackGuard = fallbackGuard;
  }

  static bootstrap(
    oidcToken: string,
    options: PlatformAdapterOptions,
  ): Readonly<PlatformAdapter> {
    const context = verifyAndParseOidcToken(oidcToken, options);
    const source = options.p1BaseUrl ?? "urn:meridian:r29-dub-sdk";
    const emitter = new CloudEventsEmitter({
      source,
      signingSecret: options.signingSecret,
      transport: options.transport,
    });
    const fallbackGuard = new P1FallbackGuard({
      nowMs: options.nowMs,
    });
    return Object.freeze(new PlatformAdapter(context, emitter, fallbackGuard));
  }

  async invokeP1<T>(
    operation: () => Promise<T>,
    fallback: (envelope: Ses2ProviderErrorEnvelope) => Promise<T> | T,
    correlationId?: string,
  ): Promise<FallbackExecutionResult<T>> {
    return this.fallbackGuard.execute(operation, fallback, correlationId);
  }

  async emitEvent<T = Record<string, unknown>>(
    params: Omit<EmitCloudEventParams<T>, "tenantId"> & { tenantId?: string },
  ): Promise<CloudEvent10<T>> {
    return this.emitter.emit<T>({
      ...params,
      tenantId: params.tenantId ?? this.context.tenantId,
    });
  }
}
