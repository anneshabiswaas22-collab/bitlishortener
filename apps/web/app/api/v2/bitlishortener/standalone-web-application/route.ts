import { createF38Handlers } from "@/lib/r29/web/standalone/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF38Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF38Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF38Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF38Handlers().DELETE(req);
}
