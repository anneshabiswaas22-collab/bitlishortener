import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { GrowthAttributionClient } from "./growth-attribution-client";

export default async function GrowthAttributionPage({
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
          {workspace.name} — Growth &amp; Attribution
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage sub-12ms anycast edge redirect Redis caches, server-side
          first-party attribution SDKs, zero-GMV-tax affiliate partner portals,
          automated W-8/W-9 payouts via R20, and deferred mobile deep linking
          for iOS and Android.
        </p>
      </div>
      <GrowthAttributionClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
