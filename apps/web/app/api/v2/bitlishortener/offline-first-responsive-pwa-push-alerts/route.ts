import { createF34Handlers } from "@/lib/r29/mobile/pwa/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF34Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF34Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF34Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF34Handlers().DELETE(req);
}
