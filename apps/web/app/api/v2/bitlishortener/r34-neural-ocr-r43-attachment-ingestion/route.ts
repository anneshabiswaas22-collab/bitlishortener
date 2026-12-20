import { createF30Handlers } from "@/lib/r29/ingest/ocr/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF30Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF30Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF30Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF30Handlers().DELETE(req);
}
