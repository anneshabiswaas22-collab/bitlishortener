import { createF22Handlers } from "@/lib/r29/collab/crdt/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF22Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF22Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF22Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF22Handlers().DELETE(req);
}
