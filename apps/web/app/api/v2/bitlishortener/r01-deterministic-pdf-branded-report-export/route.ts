import { createF24Handlers } from "@/lib/r29/export/pdf/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF24Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF24Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF24Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF24Handlers().DELETE(req);
}
