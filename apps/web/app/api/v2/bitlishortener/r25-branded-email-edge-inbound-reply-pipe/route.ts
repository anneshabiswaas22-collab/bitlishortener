import { createF26Handlers } from "@/lib/r29/comms/email/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF26Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF26Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF26Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF26Handlers().DELETE(req);
}
