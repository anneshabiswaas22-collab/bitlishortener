import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { AttributionRoutingClient } from "./attribution-routing-client";

export default async function AttributionRoutingPage({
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
          {workspace.name} — Attribution &amp; Routing
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage real-time click fraud and self-referral shields, multi-touch
          attribution models (linear, time-decay, Shapley), B2B partner deal
          registrations synced via R26 CRM, unlimited dynamic vector QR print
          assets, and smart geo, device OS, and time-window routing rules.
        </p>
      </div>
      <AttributionRoutingClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
