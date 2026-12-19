import { activeGate, gateHeaders, shortUrl } from "@/lib/link-gates/access";
import { createCheckout, verifyPayment } from "@/lib/link-gates/checkout";
import { publishUnlock, type ActiveGate } from "@/lib/link-gates/events";
import {
  ACCESS_TTL,
  CHECKOUT_TTL,
  cookieName,
  digest,
  gateFingerprint,
  issueGrant,
  verifyGrant,
} from "@/lib/link-gates/tokens";
import { prisma } from "@/lib/prisma";
import { ratelimit } from "@/lib/upstash";
import { Prisma } from "@prisma/client";
import { ipAddress, waitUntil } from "@vercel/functions";
import { NextRequest, NextResponse } from "next/server";
import * as z from "zod/v4";

type Context = { params: Promise<{ linkId: string }> };
const missing = () =>
  new NextResponse(null, { status: 404, headers: gateHeaders });
const bounce = (url: URL | string) =>
  NextResponse.redirect(url, { status: 303, headers: gateHeaders });
function fail(
  link: ActiveGate,
  reason: "invalid" | "checkout" | "busy" | "payment",
) {
  const next = shortUrl(link);
  next.searchParams.set("gate_error", reason);
  return bounce(next);
}
function grant(link: ActiveGate, orderId?: string, checkoutUrl?: string) {
  const target = shortUrl(link);
  const response = bounce(checkoutUrl || target);
  const name = orderId
    ? cookieName(orderId, "checkout")
    : cookieName(link.id, "access");
  response.cookies.set(name, issueGrant(gateFingerprint(link), orderId), {
    httpOnly: true,
    secure: target.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: orderId ? CHECKOUT_TTL : ACCESS_TTL,
  });
  return response;
}

export async function POST(req: NextRequest, { params }: Context) {
  const link = await activeGate((await params).linkId, req.headers);
  if (!link) return missing();
  if (req.headers.get("origin") !== shortUrl(link).origin)
    return new NextResponse(null, { status: 403, headers: gateHeaders });
  if (
    !req.headers
      .get("content-type")
      ?.startsWith("application/x-www-form-urlencoded") ||
    Number(req.headers.get("content-length")) > 2048
  )
    return fail(link, "invalid");
  const { success } = await ratelimit(10, "1 m").limit(
    `link-gate:${link.id}:${ipAddress(req) || "unknown"}`,
  );
  if (!success) return fail(link, "busy");
  const form = await req.formData().catch(() => null);
  const parsed = z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email())
    .safeParse(form?.get("email"));
  if (!parsed.success) return fail(link, "invalid");
  const data = {
    projectId: link.projectId,
    linkId: link.id,
    mode: link.gateMode,
    email: parsed.data,
    fingerprint: gateFingerprint(link),
  };
  if (link.gateMode === "EMAIL_GATE") {
    const leadKey = digest(JSON.stringify([data.fingerprint, data.email]));
    try {
      const record = await prisma.linkUnlock.create({
        data: { ...data, leadKey, unlockedAt: new Date() },
      });
      waitUntil(publishUnlock(link, record));
    } catch (error) {
      if (
        !(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
      )
        throw error;
      // Returning visitors regain access without duplicating leads or events.
    }
    return grant(link);
  }
  const order = await prisma.linkUnlock.create({
    data: {
      ...data,
      provider: link.gateProvider,
      amount: link.gateAmount,
      currency: link.gateCurrency,
    },
  });
  try {
    const checkout = await createCheckout(order, shortUrl(link));
    await prisma.linkUnlock.update({
      where: { id: order.id },
      data: { checkoutId: checkout.id },
    });
    return grant(link, order.id, checkout.url);
  } catch {
    await prisma.linkUnlock.deleteMany({
      where: { id: order.id, unlockedAt: null, checkoutId: null },
    });
    return fail(link, "checkout");
  }
}

export async function GET(req: NextRequest, { params }: Context) {
  const link = await activeGate((await params).linkId, req.headers);
  if (!link || link.gateMode !== "PAYWALL_GATE" || req.method !== "GET")
    return missing();
  const query = req.nextUrl.searchParams;
  const id = query.get(
    link.gateProvider === "stripe"
      ? "__gate_checkout"
      : "razorpay_payment_link_reference_id",
  );
  const fingerprint = gateFingerprint(link);
  if (
    !id ||
    !/^[a-z0-9]{20,32}$/.test(id) ||
    !verifyGrant(
      req.cookies.get(cookieName(id, "checkout"))?.value,
      fingerprint,
      id,
    )
  )
    return fail(link, "payment");
  const order = await prisma.linkUnlock.findUnique({
    where: {
      id,
      projectId: link.projectId,
      linkId: link.id,
      fingerprint,
      unlockedAt: null,
      provider: link.gateProvider,
      amount: link.gateAmount,
      currency: link.gateCurrency,
      createdAt: { gt: new Date(Date.now() - CHECKOUT_TTL * 1000) },
    },
  });
  if (!order) return fail(link, "payment");
  try {
    const paymentId = await verifyPayment(order, query);
    if (!paymentId) return fail(link, "payment");
    const unlockedAt = new Date();
    // Keep the conditional write atomic even under Prisma relation emulation.
    const completed = await prisma.$executeRaw`
      UPDATE LinkUnlock SET paymentId=${paymentId}, unlockedAt=${unlockedAt}
      WHERE id=${id} AND unlockedAt IS NULL AND checkoutId=${order.checkoutId}
    `;
    if (completed !== 1) return fail(link, "payment");
    waitUntil(publishUnlock(link, { ...order, paymentId, unlockedAt }));
    const response = grant(link);
    response.cookies.delete(cookieName(id, "checkout"));
    return response;
  } catch {
    return fail(link, "payment");
  }
}
