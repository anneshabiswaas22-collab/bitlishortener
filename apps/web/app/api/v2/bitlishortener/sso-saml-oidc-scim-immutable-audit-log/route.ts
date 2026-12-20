import { createF27Handlers } from "@/lib/r29/enterprise/sso/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF27Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF27Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF27Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF27Handlers().DELETE(req);
}
