import type { Link } from "@prisma/client";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ACCESS_TTL = 15 * 60;
export const CHECKOUT_TTL = 60 * 60;
export const cookieName = (id: string, kind: "access" | "checkout") =>
  `dub_gate_${kind}_${id}`;
export const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// updatedAt also changes when metrics are updated. Bind grants to actual access settings.
export function gateFingerprint(
  link: Pick<
    Link,
    | "id"
    | "projectId"
    | "domain"
    | "key"
    | "url"
    | "gateMode"
    | "gateProvider"
    | "gateCurrency"
    | "gateAmount"
    | "ios"
    | "android"
    | "geo"
    | "testVariants"
  >,
) {
  return digest(
    JSON.stringify([
      link.id,
      link.projectId,
      link.domain,
      link.key,
      link.url,
      link.gateMode,
      link.gateProvider,
      link.gateCurrency,
      link.gateAmount,
      link.ios,
      link.android,
      link.geo,
      link.testVariants,
    ]),
  );
}
export function equalSignature(expected: string, actual: string) {
  const left = Buffer.from(expected),
    right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

function signature(
  fingerprint: string,
  orderId: string | undefined,
  expires: number,
) {
  const secret = process.env.LINK_GATE_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("Missing link gate signing secret");
  const scope = orderId ? `checkout:${orderId}` : "access";
  return createHmac("sha256", secret)
    .update(JSON.stringify(["v1", scope, fingerprint, expires]))
    .digest("base64url");
}
export function issueGrant(fingerprint: string, orderId?: string) {
  const expires =
    Math.floor(Date.now() / 1000) + (orderId ? CHECKOUT_TTL : ACCESS_TTL);
  return `${expires}.${signature(fingerprint, orderId, expires)}`;
}
export function verifyGrant(
  value: string | undefined,
  fingerprint: string,
  orderId?: string,
) {
  if (
    !value ||
    !/^\d{10}\.[A-Za-z0-9_-]{43}$/.test(value) ||
    (process.env.LINK_GATE_SECRET?.length ?? 0) < 32
  )
    return false;
  const [expiry, mac] = value.split(".");
  const expires = Number(expiry);
  if (expires <= Math.floor(Date.now() / 1000)) return false;
  return equalSignature(signature(fingerprint, orderId, expires), mac);
}
