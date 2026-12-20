import { createF23Handlers } from "@/lib/r29/analytics/bi/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF23Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF23Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF23Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF23Handlers().DELETE(req);
}
