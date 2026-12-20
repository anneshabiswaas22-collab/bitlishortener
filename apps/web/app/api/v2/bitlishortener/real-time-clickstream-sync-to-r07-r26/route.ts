import { createF08Handlers } from "@/lib/r29/core/real-time/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createF08Handlers();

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
