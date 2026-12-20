import { createF31Handlers } from "@/lib/r29/deploy/sovereign/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF31Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF31Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF31Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF31Handlers().DELETE(req);
}
