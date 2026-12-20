import { createF36Handlers } from "@/lib/r29/infra/multi-region/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF36Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF36Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF36Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF36Handlers().DELETE(req);
}
