import { createF29Handlers } from "@/lib/r29/voice/multimodal/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF29Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF29Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF29Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF29Handlers().DELETE(req);
}
