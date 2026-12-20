import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { NetworkChannelsClient } from "./network-channels-client";

export default async function NetworkChannelsPage({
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
          {workspace.name} — Network Channels
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage SMS &amp; WhatsApp compact carrier-safe shortening, real-time
          partner leaderboards &amp; gamified bounties, sovereign self-hosted
          edge Docker enterprise packs, sub-affiliate two-tier partner network
          tracking, and automated competitor &amp; dark social attribution.
        </p>
      </div>
      <NetworkChannelsClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
