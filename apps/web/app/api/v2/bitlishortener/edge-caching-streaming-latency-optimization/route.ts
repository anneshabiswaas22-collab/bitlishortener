import { createF21Handlers } from "@/lib/r29/core/perf/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF21Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF21Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF21Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF21Handlers().DELETE(req);
}
