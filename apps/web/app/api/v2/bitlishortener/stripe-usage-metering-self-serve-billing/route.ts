import { createF20Handlers } from "@/lib/r29/billing/metering/service";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return createF20Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF20Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF20Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF20Handlers().DELETE(req);
}
