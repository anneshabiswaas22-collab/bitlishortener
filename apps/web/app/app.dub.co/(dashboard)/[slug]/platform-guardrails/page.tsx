import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { PlatformGuardrailsClient } from "./platform-guardrails-client";

export default async function PlatformGuardrailsPage({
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
          {workspace.name} — Routing, Fraud & AI Guardrails
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage geo/device/A-B split routing, bot-click fraud filtering,
          real-time clickstream sync to R07/R26, Authzed ReBAC isolation, and
          unified AI router DLP guardrails.
        </p>
      </div>
      <PlatformGuardrailsClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
