import { createF07Handlers } from "@/lib/r29/core/bot-click/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF07Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF07Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF07Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF07Handlers().DELETE(req);
}
