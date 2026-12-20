import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface OidcClaims {
  sub: string;
  tenantId: string;
  workspaceSlug: string;
  roles: string[];
  permissions: string[];
  exp: number;
  iat: number;
  iss: string;
  aud: string;
}

export type OidcVerificationFailureCode =
  | "TOKEN_MISSING"
  | "TOKEN_MALFORMED"
  | "SIGNATURE_INVALID"
  | "TOKEN_EXPIRED"
  | "ISSUER_MISMATCH"
  | "AUDIENCE_MISMATCH"
  | "TENANT_MISMATCH";

export type OidcVerificationResult =
  | { valid: true; claims: OidcClaims; tokenHash: string }
  | { valid: false; code: OidcVerificationFailureCode; message: string };

export interface VerifyOidcJwtOptions {
  secret: string;
  expectedIssuer?: string;
  expectedAudience?: string;
  expectedTenantId?: string;
  nowEpochSeconds?: number;
}

export interface RequireOidcGuardOptions {
  secret?: string;
  expectedIssuer?: string;
  expectedAudience?: string;
}

const SPOOFABLE_IDENTITY_HEADERS: readonly string[] = [
  "tenant-id",
  "actor-id",
  "actor-roles",
  "actor-permissions",
].map((suffix) => `x-${suffix}`);

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function encodeBase64Url(input: string | Buffer): string {
  return (typeof input === "string" ? Buffer.from(input, "utf8") : input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(segment: string): Buffer | null {
  if (!segment || !BASE64URL_PATTERN.test(segment)) {
    return null;
  }
  const paddedLength = Math.ceil(segment.length / 4) * 4;
  const padded = segment
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(paddedLength, "=");
  try {
    return Buffer.from(padded, "base64");
  } catch {
    return null;
  }
}

function computeTokenHashSha256(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function computeHs256Signature(signingInput: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(signingInput, "utf8").digest();
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((entry) => typeof entry === "string")
  );
}

function parseOidcClaims(value: unknown): OidcClaims | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.sub !== "string" ||
    record.sub.trim() === "" ||
    typeof record.tenantId !== "string" ||
    record.tenantId.trim() === "" ||
    typeof record.workspaceSlug !== "string" ||
    !isStringArray(record.roles) ||
    !isStringArray(record.permissions) ||
    typeof record.exp !== "number" ||
    !Number.isFinite(record.exp) ||
    typeof record.iat !== "number" ||
    !Number.isFinite(record.iat) ||
    typeof record.iss !== "string" ||
    record.iss.trim() === "" ||
    typeof record.aud !== "string" ||
    record.aud.trim() === ""
  ) {
    return null;
  }

  return {
    sub: record.sub,
    tenantId: record.tenantId,
    workspaceSlug: record.workspaceSlug,
    roles: [...record.roles],
    permissions: [...record.permissions],
    exp: record.exp,
    iat: record.iat,
    iss: record.iss,
    aud: record.aud,
  };
}

function fail(
  code: OidcVerificationFailureCode,
  message: string,
): OidcVerificationResult {
  return { valid: false, code, message };
}

export function signOidcJwt(claims: OidcClaims, secret: string): string {
  if (!secret || secret.trim().length === 0) {
    throw new Error("OIDC JWT signing secret must be a non-empty string.");
  }

  const headerSegment = encodeBase64Url(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  );
  const payloadSegment = encodeBase64Url(JSON.stringify(claims));
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signatureSegment = encodeBase64Url(
    computeHs256Signature(signingInput, secret),
  );

  return `${signingInput}.${signatureSegment}`;
}

export function verifyOidcJwt(
  token: string,
  options: VerifyOidcJwtOptions,
): OidcVerificationResult {
  if (!options.secret || options.secret.trim().length === 0) {
    return fail(
      "SIGNATURE_INVALID",
      "OIDC verification secret is missing or empty.",
    );
  }

  const normalizedToken = token.trim();
  if (!normalizedToken) {
    return fail("TOKEN_MISSING", "OIDC bearer token is missing.");
  }

  const parts = normalizedToken.split(".");
  if (parts.length !== 3) {
    return fail(
      "TOKEN_MALFORMED",
      "OIDC JWT must contain exactly three dot-separated segments.",
    );
  }

  const [headerSegment, payloadSegment, signatureSegment] = parts;
  const headerBuffer = decodeBase64Url(headerSegment);
  const payloadBuffer = decodeBase64Url(payloadSegment);
  const signatureBuffer = decodeBase64Url(signatureSegment);

  if (!headerBuffer || !payloadBuffer || !signatureBuffer) {
    return fail(
      "TOKEN_MALFORMED",
      "OIDC JWT contains invalid base64url encoding.",
    );
  }

  let parsedHeader: unknown;
  try {
    parsedHeader = JSON.parse(headerBuffer.toString("utf8"));
  } catch {
    return fail("TOKEN_MALFORMED", "OIDC JWT header is not valid JSON.");
  }

  if (
    typeof parsedHeader !== "object" ||
    parsedHeader === null ||
    (parsedHeader as Record<string, unknown>).alg !== "HS256"
  ) {
    return fail(
      "TOKEN_MALFORMED",
      "OIDC JWT must use HS256 signing algorithm.",
    );
  }

  const signingInput = `${headerSegment}.${payloadSegment}`;
  const expectedSignature = computeHs256Signature(signingInput, options.secret);

  if (
    signatureBuffer.length !== expectedSignature.length ||
    !timingSafeEqual(signatureBuffer, expectedSignature)
  ) {
    return fail("SIGNATURE_INVALID", "OIDC JWT signature verification failed.");
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(payloadBuffer.toString("utf8"));
  } catch {
    return fail("TOKEN_MALFORMED", "OIDC JWT payload is not valid JSON.");
  }

  const claims = parseOidcClaims(parsedPayload);
  if (!claims) {
    return fail(
      "TOKEN_MALFORMED",
      "OIDC JWT payload is missing required claims.",
    );
  }

  const nowEpochSeconds =
    options.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (claims.exp <= nowEpochSeconds) {
    return fail("TOKEN_EXPIRED", "OIDC JWT has expired.");
  }

  if (
    options.expectedIssuer !== undefined &&
    claims.iss !== options.expectedIssuer
  ) {
    return fail("ISSUER_MISMATCH", "OIDC JWT issuer does not match expected.");
  }

  if (
    options.expectedAudience !== undefined &&
    claims.aud !== options.expectedAudience
  ) {
    return fail(
      "AUDIENCE_MISMATCH",
      "OIDC JWT audience does not match expected.",
    );
  }

  if (
    options.expectedTenantId !== undefined &&
    claims.tenantId !== options.expectedTenantId
  ) {
    return fail(
      "TENANT_MISMATCH",
      "OIDC JWT tenantId does not match expected workspace.",
    );
  }

  return {
    valid: true,
    claims,
    tokenHash: computeTokenHashSha256(normalizedToken),
  };
}

export function requireOidcGuard(
  request: Request,
  options: RequireOidcGuardOptions,
): OidcVerificationResult {
  for (const forbiddenHeader of SPOOFABLE_IDENTITY_HEADERS) {
    const headerValue = request.headers.get(forbiddenHeader);
    if (headerValue !== null && headerValue.trim() !== "") {
      return fail(
        "TOKEN_MALFORMED",
        `Spoofable identity header "${forbiddenHeader}" is rejected.`,
      );
    }
  }

  if (!options.secret || options.secret.trim().length === 0) {
    return fail(
      "SIGNATURE_INVALID",
      "OIDC guard secret is not configured; failing closed.",
    );
  }

  const authorization = request.headers.get("authorization");
  if (authorization === null || authorization.trim() === "") {
    return fail("TOKEN_MISSING", "Authorization header is required.");
  }

  if (!authorization.startsWith("Bearer ")) {
    return fail(
      "TOKEN_MALFORMED",
      "Authorization header must use the Bearer scheme.",
    );
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) {
    return fail("TOKEN_MISSING", "Bearer token is empty.");
  }

  return verifyOidcJwt(token, {
    secret: options.secret,
    expectedIssuer: options.expectedIssuer,
    expectedAudience: options.expectedAudience,
  });
}
