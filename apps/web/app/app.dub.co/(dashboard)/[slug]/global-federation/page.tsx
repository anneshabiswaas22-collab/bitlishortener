import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { GlobalFederationClient } from "./global-federation-client";

export default async function GlobalFederationPage({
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
          {workspace.name} — Global Federation
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage active-active multi-region geo-replication shards, cross-org
          federated sharing data marketplace contracts, standalone web &amp;
          desktop application sessions, and final platform integration bindings
          for P1 Meridian Revenue OS.
        </p>
      </div>
      <GlobalFederationClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
