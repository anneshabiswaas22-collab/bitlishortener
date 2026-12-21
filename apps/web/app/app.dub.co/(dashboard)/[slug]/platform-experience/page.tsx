import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { PlatformExperienceClient } from "./platform-experience-client";

export default async function PlatformExperiencePage({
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
          {workspace.name} — Platform Experience &amp; Delivery
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage edge caching &amp; streaming latency policies, R11 CRDT
          multiplayer co-editing &amp; presence documents, R37 embedded
          analytics executive dashboards, R01 deterministic branded PDF report
          exports, and R16 feature flags &amp; controlled rollout SDKs.
        </p>
      </div>
      <PlatformExperienceClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
