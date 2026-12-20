import { createF33Handlers } from "@/lib/r29/ux/i18n/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF33Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF33Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF33Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF33Handlers().DELETE(req);
}
