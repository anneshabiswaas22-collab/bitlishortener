import { recomputeWorkspaceUsage } from "@/lib/api/billing/recompute-workspace-usage";
import { billingLimits, getPlanCapabilities } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import { APP_DOMAIN } from "@dub/utils";
import { Prisma, type BillingContract } from "@prisma/client";
import {
  availableOffers,
  billingConflict,
  offers,
  safeUrl,
  type Period,
  type Provider,
  type Tier,
} from "./catalog";
import type { Notice } from "./notifications";
import { gateways, quoteOffer } from "./providers";

export async function startCheckout(
  workspaceId: string,
  email: string,
  provider: Provider,
  plan: Tier,
  period: Period,
) {
  const offer = availableOffers(provider).find(
    (o) => o.plan === plan && o.period === period,
  );
  if (!offer)
    return billingConflict(
      "This plan and billing interval are unavailable through this provider.",
    );
  await quoteOffer(provider, offer);
  const reservation = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Project WHERE id = ${workspaceId} FOR UPDATE`;
    const workspace = await tx.project.findUniqueOrThrow({
      where: { id: workspaceId },
    });
    const current = await tx.billingContract.findUnique({
      where: { currentWorkspaceId: workspaceId },
    });
    if (current) {
      if (
        current.status === "pending" &&
        current.checkoutUrl &&
        current.provider === provider &&
        current.requestedPrice === offer.price
      )
        return { url: current.checkoutUrl } as const;
      // A process can stop after reserving a checkout. No client receives its URL until the DB commit.
      if (
        current.status === "creating" &&
        !current.checkoutId &&
        Date.now() - current.createdAt.getTime() > 120000
      ) {
        await tx.billingContract.update({
          where: { id: current.id },
          data: { currentWorkspaceId: null, status: "abandoned" },
        });
      } else
        return billingConflict(
          "A subscription or checkout already exists. Resume it or manage it in Billing.",
        );
    }
    if (workspace.plan !== "free" || workspace.stripeId || workspace.disabledAt)
      return billingConflict(
        "Manage the existing workspace subscription from Billing.",
      );
    const contract = await tx.billingContract.create({
      data: {
        provider,
        workspaceId,
        currentWorkspaceId: workspaceId,
        requestedPrice: offer.price,
      },
    });
    await tx.project.update({
      where: { id: workspaceId },
      data: { billingProvider: provider, billingStatus: "pending" },
    });
    return { contract, slug: workspace.slug } as const;
  });
  if (reservation.url) return reservation.url;
  const contract = reservation.contract!;
  const session = await gateways[provider].checkout({
    reference: contract.id,
    price: offer.price,
    period,
    email,
    returnUrl:
      APP_DOMAIN +
      "/" +
      encodeURIComponent(reservation.slug!) +
      "/settings/billing",
  });
  const url = safeUrl(session.url);
  if (!url || !session.id) throw new Error("Invalid payment provider checkout");
  const saved = await prisma.billingContract.updateMany({
    where: {
      id: contract.id,
      currentWorkspaceId: workspaceId,
      status: "creating",
    },
    data: { checkoutId: session.id, checkoutUrl: url, status: "pending" },
  });
  if (!saved.count)
    return billingConflict("Checkout was superseded. Reopen Billing.");
  return url;
}

class ConcurrentDelivery extends Error {}
export async function reconcile(provider: Provider, notice: Notice) {
  const { eventId, externalId, reference, expiredCheckout } = notice;
  if (!externalId && !reference) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    const contract = await prisma.billingContract.findFirst({
      include: {
        workspace: {
          select: {
            id: true,
            billingCycleStart: true,
            planPeriod: true,
            webhookEnabled: true,
          },
        },
      },
      where: {
        provider,
        OR: [
          ...(reference ? [{ id: reference }] : []),
          ...(externalId ? [{ externalId }] : []),
        ],
      },
    });
    if (!contract?.currentWorkspaceId) return;
    if (
      await prisma.billingDelivery.findUnique({
        where: { provider_eventId: { provider, eventId } },
      })
    )
      return;
    if (!contract.checkoutId)
      throw new Error("Checkout reservation is being persisted");
    if (
      expiredCheckout &&
      (contract.checkoutId !== expiredCheckout || contract.externalId)
    )
      return;
    if (!expiredCheckout && !externalId) return;
    if (externalId && contract.externalId && contract.externalId !== externalId)
      return;
    // Validate the original server-created checkout even when the buyer can edit custom data.
    if (externalId && !contract.externalId) {
      const bound = await gateways[provider].subscriptionForCheckout(
        contract.checkoutId,
      );
      if (!bound)
        throw new Error(
          "Provider is still linking the subscription to checkout",
        );
      if (bound !== externalId) return;
    }
    const live = externalId
      ? await gateways[provider].snapshot(externalId)
      : null;
    const status = live?.status ?? "ended";
    const paid = status === "active" || status === "trialing";
    const offer = live
      ? offers(provider).find((o) => o.price === live.price)
      : null;
    if (paid && (!offer || !live?.end))
      throw new Error(
        "Subscription has an unmapped price or missing billing period",
      );
    const plan = paid && offer ? offer.plan : "free";
    const capabilities = getPlanCapabilities(plan);
    const resetUsage =
      contract.workspace.planPeriod === "yearly" &&
      paid &&
      offer?.period === "monthly";
    const usage = resetUsage
      ? await recomputeWorkspaceUsage({
          id: contract.workspaceId,
          billingCycleStart:
            live?.start?.getUTCDate() ?? contract.workspace.billingCycleStart,
        })
      : null;
    const recorded = await prisma
      .$transaction(async (tx) => {
        // Checkout creation and delivery acquire the workspace lock in the same order.
        await tx.$queryRaw`SELECT id FROM Project WHERE id = ${contract.workspaceId} FOR UPDATE`;
        const seen = await tx.billingContract.updateMany({
          where: {
            id: contract.id,
            revision: contract.revision,
            currentWorkspaceId: contract.workspaceId,
          },
          data: {
            revision: { increment: 1 },
            status,
            externalId,
            ...(status === "ended" ||
            (contract.pendingPrice && live?.price === contract.pendingPrice)
              ? { pendingPrice: null }
              : {}),
            currentWorkspaceId:
              status === "ended" ? null : contract.workspaceId,
            ...(status !== "pending" && { checkoutUrl: null }),
          },
        });
        if (!seen.count) throw new ConcurrentDelivery();
        await tx.project.update({
          where: { id: contract.workspaceId },
          data: {
            plan,
            planTier: 1,
            ...billingLimits(plan, offer?.period, status === "trialing"),
            ...(!capabilities.canCreateWebhooks && { webhookEnabled: false }),
            ...(!capabilities.canTrackConversions && {
              conversionEnabled: false,
            }),
            ...(usage && { ...usage, aiUsage: 0 }),
            billingProvider: provider,
            billingStatus: status,
            planPeriod: status === "ended" ? null : offer?.period,
            trialEndsAt: status === "trialing" ? live?.end : null,
            billingCycleStart: live?.start?.getUTCDate(),
            billingCycleEndsAt: live?.end ?? null,
            paymentFailedAt: status === "past_due" ? new Date() : null,
            subscriptionCanceledAt: live?.cancelAtEnd
              ? live.end
              : provider === "razorpay" && status !== "ended"
                ? undefined
                : null,
          },
        });
        if (
          !capabilities.canCreateWebhooks &&
          contract.workspace.webhookEnabled
        ) {
          await tx.webhook.updateMany({
            where: { projectId: contract.workspaceId, disabledAt: null },
            data: { disabledAt: new Date() },
          });
        }
        await tx.billingDelivery.create({
          data: { provider, eventId, contractId: contract.id },
        });
        return true;
      })
      .catch((e) => {
        if (
          e instanceof ConcurrentDelivery ||
          (e instanceof Prisma.PrismaClientKnownRequestError &&
            ["P2002", "P2034"].includes(e.code))
        )
          return false;
        throw e;
      });
    if (recorded) return;
  }
  throw new Error("Concurrent subscription changes, retry delivery");
}

export async function manageSubscription(
  workspaceId: string,
  action: "change" | "cancel" | "abandon",
  plan?: Tier,
  period?: Period,
) {
  const token = crypto.randomUUID();
  const c = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Project WHERE id = ${workspaceId} FOR UPDATE`;
    const contract = await tx.billingContract.findUnique({
      where: { currentWorkspaceId: workspaceId },
    });
    if (!contract?.checkoutId)
      return billingConflict("There is no manageable checkout yet.");
    if (contract.changeDeadline && contract.changeDeadline > new Date())
      return billingConflict("A billing change is already in progress.");
    await tx.billingContract.update({
      where: { id: contract.id },
      data: {
        changeToken: token,
        changeDeadline: new Date(Date.now() + 10 * 60000),
      },
    });
    return { ...contract, checkoutId: contract.checkoutId };
  });
  try {
    await applyChange(c, action, plan, period);
  } finally {
    await prisma.billingContract.updateMany({
      where: { id: c.id, changeToken: token },
      data: { changeToken: null, changeDeadline: null },
    });
  }
}
async function applyChange(
  c: BillingContract & { checkoutId: string },
  action: "change" | "cancel" | "abandon",
  plan?: Tier,
  period?: Period,
) {
  const workspaceId = c.workspaceId;
  const gateway = gateways[c.provider];
  if (action === "abandon") {
    if (c.status !== "pending" || (c.externalId && c.provider !== "razorpay"))
      return billingConflict("The checkout has already been used.");
    if (c.provider === "razorpay") {
      const state = await gateway.snapshot(c.checkoutId);
      if (state.status !== "pending" && state.status !== "ended")
        return billingConflict("This subscription is already in use.");
      if (state.status !== "ended") await gateway.abandon(c.checkoutId);
      await reconcile(c.provider, {
        eventId: crypto.randomUUID(),
        reference: c.id,
        externalId: c.checkoutId,
      });
    } else {
      await gateway.abandon(c.checkoutId);
      await reconcile(c.provider, {
        eventId: crypto.randomUUID(),
        reference: c.id,
        expiredCheckout: c.checkoutId,
      });
    }
    return;
  }
  if (!c.externalId || ["pending", "creating"].includes(c.status))
    return billingConflict("Complete checkout first.");
  const live = await gateway.snapshot(c.externalId);
  const cancelRequested =
    live.cancelAtEnd ||
    (c.provider === "razorpay" &&
      !!(
        await prisma.project.findUniqueOrThrow({
          where: { id: workspaceId },
          select: { subscriptionCanceledAt: true },
        })
      ).subscriptionCanceledAt);
  if (action === "cancel") {
    if (!cancelRequested && live.status !== "ended")
      await gateway.cancel(c.externalId);
    if (c.provider === "razorpay") {
      await prisma.project.updateMany({
        where: {
          id: workspaceId,
          billingContracts: {
            some: { id: c.id, currentWorkspaceId: workspaceId },
          },
        },
        data: { subscriptionCanceledAt: new Date() },
      });
    }
  } else {
    const offer = availableOffers(c.provider).find(
      (o) => o.plan === plan && o.period === period,
    );
    if (!offer) return billingConflict("The requested plan is unavailable.");
    if (cancelRequested || live.status === "ended")
      return billingConflict("This subscription is ending.");
    if (live.price !== offer.price && c.pendingPrice !== offer.price) {
      await quoteOffer(c.provider, offer);
      await gateway.change(c.externalId, offer.price);
      if (c.provider === "razorpay")
        await prisma.billingContract.updateMany({
          where: { id: c.id, currentWorkspaceId: workspaceId },
          data: { pendingPrice: offer.price },
        });
    }
  }
  await reconcile(c.provider, {
    eventId: crypto.randomUUID(),
    reference: c.id,
    externalId: c.externalId,
  });
}
