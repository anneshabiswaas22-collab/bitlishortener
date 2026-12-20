import { createF32Handlers } from "@/lib/r29/plugins/runtime/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF32Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF32Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF32Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF32Handlers().DELETE(req);
}
