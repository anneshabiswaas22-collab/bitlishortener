import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { EdgeControlClient } from "./edge-control-client";

export default async function EdgeControlPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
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
          {workspace.name} — Edge & Revenue Control Plane
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage sub-10ms edge redirects, revenue attribution pipelines, custom
          branded SSL domains, dynamic QR deep links, and affiliate commission
          ledgers.
        </p>
      </div>
      <EdgeControlClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
