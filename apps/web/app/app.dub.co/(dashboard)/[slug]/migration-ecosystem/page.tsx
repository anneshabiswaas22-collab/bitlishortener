import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { MigrationEcosystemClient } from "./migration-ecosystem-client";

export default async function MigrationEcosystemPage({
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
          {workspace.name} — Migration Ecosystem
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage one-click Bitly, Rebrandly &amp; Dub zero-downtime imports,
          affiliate marketplace opt-in partner discovery, agency multi-client
          workspaces with unified billing, dynamic OpenGraph social preview
          cards, and MCP server agentic link &amp; attribution ops.
        </p>
      </div>
      <MigrationEcosystemClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
