import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { ConversionCommerceClient } from "./conversion-commerce-client";

export default async function ConversionCommercePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const session = await getSession();
  if (!session || !session.user) {
    redirect("/login");
  }

  const { slug } = await params;

  const workspace = await prisma.project.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true },
  });

  if (!workspace) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">
          {workspace.name} — Conversion &amp; Commerce
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage edge A/B split testing links integrated with R16,
          multi-processor revenue webhooks (Stripe, Paddle, Razorpay), creator
          and influencer promo code attribution, automated Meta, Google, and
          TikTok Conversion API (CAPI) forwarding, and custom branded
          link-in-bio partner microsites.
        </p>
      </div>
      <ConversionCommerceClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
