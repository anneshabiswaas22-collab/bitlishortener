import { createF39Handlers } from "@/lib/r29/desktop/standalone/service";

export const dynamic = "force-dynamic";

const handlers = createF39Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
