import { getSession } from "@/lib/auth/utils";
import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import { EnterpriseIntelligenceClient } from "./enterprise-intelligence-client";

export default async function EnterpriseIntelligencePage({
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
          {workspace.name} — Enterprise Intelligence
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Manage R25 branded email edge &amp; inbound reply pipes, SSO/SAML/OIDC
          &amp; SCIM immutable audit logs, R42 LightRAG multi-hop graph context
          enrichment, R02 multilingual TTS &amp; R10 voice command sessions, and
          R34 neural OCR &amp; R43 attachment ingestion jobs.
        </p>
      </div>
      <EnterpriseIntelligenceClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
      />
    </div>
  );
}
