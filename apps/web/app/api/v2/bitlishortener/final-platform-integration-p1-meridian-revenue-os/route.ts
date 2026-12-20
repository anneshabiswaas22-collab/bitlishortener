import { createF40Handlers } from "@/lib/r29/platform/integration/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF40Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF40Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF40Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF40Handlers().DELETE(req);
}
