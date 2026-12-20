import { createF03Handlers } from "@/lib/r29/core/custom/service";

const handlers = createF03Handlers();

export async function GET(req: Request): Promise<Response> {
  return handlers.GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return handlers.POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return handlers.PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return handlers.DELETE(req);
}
