import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { PlatformOpsClient } from "./platform-ops-client";

export default async function PlatformOpsPage({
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
          {workspace.name} — Platform Operations &amp; Ecosystem
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage R07 telemetry &amp; usage metering hooks, typed MCP server tool
          contracts, R03 CloudEvents durable workflow bridges, R24 hybrid
          lexical/vector search adapters, and automated contract &amp; load
          regression CI suites.
        </p>
      </div>
      <PlatformOpsClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
