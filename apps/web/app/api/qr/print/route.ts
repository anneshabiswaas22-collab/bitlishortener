import { DubApiError } from "@/lib/api/errors";
import { getLinkOrThrow } from "@/lib/api/links/get-link-or-throw";
import { parseRequestBody } from "@/lib/api/utils";
import { withWorkspace } from "@/lib/auth";
import { verifyFolderAccess } from "@/lib/folder/permissions";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import { printDesignSchema, printFormatSchema } from "@/lib/qr/print-design";
import { exportPrintLabel } from "@/lib/qr/print-export";
import { linkConstructor } from "@dub/utils";
import * as z from "zod/v4";

const requestSchema = z.object({
  domain: z.string().min(1).max(253),
  key: z.string().min(1).max(191),
  design: printDesignSchema,
  format: printFormatSchema,
});

export const POST = withWorkspace(
  async ({ req, workspace, session, headers }) => {
    if (!getPlanCapabilities(workspace.plan).canUseQrPrintStudio)
      throw new DubApiError({
        code: "forbidden",
        message: "QR print studio requires Pro or above.",
      });
    const { domain, key, design, format } = requestSchema.parse(
      await parseRequestBody(req),
    );
    const link = await getLinkOrThrow({
      domain,
      key,
      workspaceId: workspace.id,
    });
    if (link.folderId)
      await verifyFolderAccess({
        workspace,
        userId: session.user.id,
        folderId: link.folderId,
        requiredPermission: "folders.read",
      });
    const file = await exportPrintLabel(
      linkConstructor({ domain: link.domain, key: link.key }),
      design,
      format,
    );
    const responseHeaders = new Headers(headers);
    responseHeaders.set("Content-Type", file.type);
    responseHeaders.set(
      "Content-Disposition",
      `attachment; filename="qr-label.${format}"`,
    );
    responseHeaders.set("Cache-Control", "private, no-store");
    return new Response(new Uint8Array(file.bytes), {
      headers: responseHeaders,
    });
  },
  { requiredPermissions: ["links.read"], logRequestBody: false },
);
