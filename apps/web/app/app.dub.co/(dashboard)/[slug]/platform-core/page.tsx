import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { PlatformCoreClient } from "./platform-core-client";

export default async function PlatformCorePage({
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
          {workspace.name} — Platform Core &amp; Commercialization
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage frozen v1.0 OpenAPI &amp; gRPC typed client SDKs, Postgres
          &amp; object-store partitioning and backups, R08 zero-knowledge E2EE
          vault secrets, zero-friction importers &amp; interactive templates,
          and Stripe usage metering &amp; self-serve billing.
        </p>
      </div>
      <PlatformCoreClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
