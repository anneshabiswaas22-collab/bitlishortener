import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEYLEN = 32;
const PBKDF2_DIGEST = "sha256";

/**
 * Zero-storage password hashing using PBKDF2-SHA256 with random 16-byte salt.
 * Output format: `pbkdf2_sha256$<iterations>$<saltHex>$<hashHex>`
 */
export function hashGatedLinkPassword(plaintext: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(
    plaintext,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyGatedLinkPassword(
  plaintext: string,
  storedHash: string,
): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000) return false;
  const salt = Buffer.from(parts[2], "hex");
  const expected = Buffer.from(parts[3], "hex");
  if (salt.length < 8 || expected.length !== PBKDF2_KEYLEN) return false;
  const actual = pbkdf2Sync(
    plaintext,
    salt,
    iterations,
    expected.length,
    PBKDF2_DIGEST,
  );
  return timingSafeEqual(actual, expected);
}

export interface GateAccessEvaluation {
  allowed: boolean;
  httpStatus: 200 | 401 | 403 | 410;
  reason: string;
}

export function evaluateGatedLinkAccess(params: {
  passwordCandidate: string;
  storedPasswordHash: string;
  clickCount: number;
  clickCap: number;
  expiresAtIso: string;
  nowIso: string;
  visitorCountry: string;
  allowedCountries: readonly string[];
}): GateAccessEvaluation {
  if (Date.parse(params.nowIso) >= Date.parse(params.expiresAtIso)) {
    return { allowed: false, httpStatus: 410, reason: "Link has expired." };
  }
  if (params.clickCount >= params.clickCap) {
    return {
      allowed: false,
      httpStatus: 410,
      reason: "Link click cap reached.",
    };
  }
  const normalizedCountry = params.visitorCountry.trim().toUpperCase();
  const normalizedAllowed = params.allowedCountries.map((c) =>
    c.trim().toUpperCase(),
  );
  if (
    normalizedAllowed.length > 0 &&
    !normalizedAllowed.includes(normalizedCountry)
  ) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: `Region ${normalizedCountry || "UNKNOWN"} is not permitted.`,
    };
  }
  if (
    !verifyGatedLinkPassword(
      params.passwordCandidate,
      params.storedPasswordHash,
    )
  ) {
    return {
      allowed: false,
      httpStatus: 401,
      reason: "Invalid link password.",
    };
  }
  return { allowed: true, httpStatus: 200, reason: "Access granted." };
}
