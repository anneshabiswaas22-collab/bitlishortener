import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { LifecycleGovernanceClient } from "./lifecycle-governance-client";

export default async function LifecycleGovernancePage({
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
          {workspace.name} — Lifecycle Governance
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage automated partner onboarding &amp; R25 drip sequences, link rot
          monitors with auto-fallback redirects, UTM governance taxonomy
          enforcement, cross-channel partner asset swipe-file kits, and
          password-protected, expiring, geofenced links.
        </p>
      </div>
      <LifecycleGovernanceClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
