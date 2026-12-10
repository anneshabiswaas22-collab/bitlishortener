import { getLinkOrThrow } from "@/lib/api/links/get-link-or-throw";
import { parseRequestBody } from "@/lib/api/utils";
import { withWorkspace } from "@/lib/auth";
import { verifyFolderAccess } from "@/lib/folder/permissions";
import { DEFAULT_PIXEL_DELAY, pixelSchema } from "@/lib/pixels/config";
import { createWorkspacePixel } from "@/lib/pixels/store";
import { getPixelLimit } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

export const GET = withWorkspace(
  async ({ workspace, session, searchParams, headers, permissions }) => {
    const link = searchParams.linkId
      ? await getLinkOrThrow({
          workspaceId: workspace.id,
          linkId: searchParams.linkId,
        })
      : null;
    if (link?.folderId)
      await verifyFolderAccess({
        workspace,
        userId: session.user.id,
        folderId: link.folderId,
        requiredPermission: "folders.read",
      });
    const [items, attached] = await Promise.all([
      prisma.pixel.findMany({
        where: { projectId: workspace.id },
        select: { id: true, name: true, provider: true, externalId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      link
        ? prisma.linkPixel.findMany({
            where: { linkId: link.id, pixel: { projectId: workspace.id } },
            select: { pixelId: true },
          })
        : [],
    ]);
    return NextResponse.json(
      {
        items,
        canManage: permissions.includes("workspaces.write"),
        limit: getPixelLimit(workspace.plan),
        selection: {
          pixelIds: attached.map((p) => p.pixelId),
          delayMs: link?.pixelDelayMs ?? DEFAULT_PIXEL_DELAY,
        },
      },
      { headers },
    );
  },
  { requiredPermissions: ["links.read"] },
);

export const POST = withWorkspace(
  async ({ req, workspace, headers }) => {
    const data = pixelSchema.parse(await parseRequestBody(req));
    return NextResponse.json(await createWorkspacePixel(workspace.id, data), {
      status: 201,
      headers,
    });
  },
  { requiredPermissions: ["workspaces.write"] },
);
