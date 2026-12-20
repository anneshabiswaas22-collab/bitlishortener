import { createF18Handlers } from "@/lib/r29/security/e2ee/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF18Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF18Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF18Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF18Handlers().DELETE(req);
}
