import { withWorkspace } from "@/lib/auth";
import {
  availableOffers,
  billingConflict,
  paidTiers,
  periods,
  providers,
} from "@/lib/billing/catalog";
import { quoteOffer } from "@/lib/billing/providers";
import { manageSubscription, startCheckout } from "@/lib/billing/subscriptions";
import { billingLimits, billingTiers } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import * as z from "zod/v4";

const plan = z.enum(paidTiers),
  period = z.enum(periods);
const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("checkout"),
    provider: z.enum(providers),
    plan,
    period,
  }),
  z.object({ action: z.literal("change"), plan, period }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("abandon") }),
]);
export const GET = withWorkspace(
  async ({ workspace, permissions, searchParams }) => {
    if (searchParams.quote) {
      const q = z
        .object({ quote: z.enum(providers), plan, period })
        .parse(searchParams);
      const offer = availableOffers(q.quote).find(
        (o) => o.plan === q.plan && o.period === q.period,
      );
      if (!offer) return billingConflict("Price unavailable.");
      return Response.json(await quoteOffer(q.quote, offer), {
        headers: { "Cache-Control": "private, max-age=60" },
      });
    }
    const current = await prisma.billingContract.findUnique({
      where: { currentWorkspaceId: workspace.id },
    });
    const choices = providers.flatMap((provider) =>
      availableOffers(provider).map((o) => ({
        provider,
        plan: o.plan,
        period: o.period,
      })),
    );
    return Response.json(
      {
        enabled:
          !!current ||
          !!workspace.billingProvider ||
          (!workspace.stripeId &&
            workspace.plan === "free" &&
            choices.length > 0 &&
            !workspace.disabledAt),
        canManage: permissions.includes("billing.write"),
        choices,
        tiers: billingTiers.map((plan) => ({
          plan,
          seats: billingLimits(plan).usersLimit,
          links: billingLimits(plan).linksLimit,
        })),
        plan: workspace.plan,
        period: workspace.planPeriod,
        status: workspace.billingStatus,
        endsAt: workspace.billingCycleEndsAt,
        cancelAtEnd: !!workspace.subscriptionCanceledAt,
        current: current
          ? {
              provider: current.provider,
              status: current.status,
              pendingPlan:
                availableOffers(current.provider).find(
                  (o) => o.price === current.pendingPrice,
                )?.plan ?? null,
              retry:
                current.status === "creating" &&
                Date.now() - current.createdAt.getTime() > 120000,
              resume: permissions.includes("billing.write")
                ? current.checkoutUrl
                : null,
            }
          : null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
  { requiredPermissions: ["workspaces.read"] },
);
export const POST = withWorkspace(
  async ({ workspace, session, req }) => {
    if (workspace.disabledAt)
      return billingConflict(
        "Contact billing support to reactivate this workspace.",
      );
    const data = input.parse(await req.json());
    if (data.action === "checkout")
      return Response.json({
        url: await startCheckout(
          workspace.id,
          session.user.email,
          data.provider,
          data.plan,
          data.period,
        ),
      });
    await manageSubscription(
      workspace.id,
      data.action,
      data.action === "change" ? data.plan : undefined,
      data.action === "change" ? data.period : undefined,
    );
    return Response.json({ ok: true });
  },
  { requiredPermissions: ["billing.write"] },
);
