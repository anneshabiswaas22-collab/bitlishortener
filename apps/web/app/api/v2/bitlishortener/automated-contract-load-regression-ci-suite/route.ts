import { createF15Handlers } from "@/lib/r29/tests/ci-suite/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF15Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF15Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF15Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF15Handlers().DELETE(req);
}
