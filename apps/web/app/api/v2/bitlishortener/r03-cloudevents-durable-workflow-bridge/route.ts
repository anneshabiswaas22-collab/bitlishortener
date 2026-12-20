import { createF13Handlers } from "@/lib/r29/integrations/n8n/service";

export const dynamic = "force-dynamic";

const handlers = createF13Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
