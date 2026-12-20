import { createF02Handlers } from "@/lib/r29/core/conversion/service";
import { getR29Batch1Runtime } from "@/lib/r29/shared/composition-root";

const handlers = createF02Handlers(() => getR29Batch1Runtime());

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
