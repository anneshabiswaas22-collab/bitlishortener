import { createF37Handlers } from "@/lib/r29/enterprise/federation/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF37Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF37Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF37Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF37Handlers().DELETE(req);
}
