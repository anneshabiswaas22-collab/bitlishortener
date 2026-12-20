import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { TrustScaleClient } from "./trust-scale-client";

export default async function TrustScalePage({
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
          {workspace.name} — Trust &amp; Scale
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage real-time phishing, malware, and brand-abuse guards, tiered,
          recurring, and lifetime commission rules, white-label custom-domain
          zero-branding portals, bulk CSV/API 100k link &amp; QR batch
          factories, and native R07 PostHog &amp; R37 SQL/BI attribution syncs.
        </p>
      </div>
      <TrustScaleClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
