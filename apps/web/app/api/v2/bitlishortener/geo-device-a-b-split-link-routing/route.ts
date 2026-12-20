import { createF06Handlers } from "@/lib/r29/core/geo-device-a-b/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF06Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF06Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF06Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF06Handlers().DELETE(req);
}
