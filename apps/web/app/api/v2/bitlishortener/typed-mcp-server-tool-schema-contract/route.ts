import { createF12Handlers } from "@/lib/r29/api/mcp/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF12Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF12Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF12Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF12Handlers().DELETE(req);
}
