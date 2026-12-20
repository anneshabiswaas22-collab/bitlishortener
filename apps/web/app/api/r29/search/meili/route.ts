import { createF14Handlers } from "@/lib/r29/search/meili/service";

export const dynamic = "force-dynamic";

const handlers = createF14Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
