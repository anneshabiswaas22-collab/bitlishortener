import { createF28Handlers } from "@/lib/r29/ai/graph-rag/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF28Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF28Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF28Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF28Handlers().DELETE(req);
}
