import { createF01Handlers } from "@/lib/r29/core/sub-10ms/service";

const handlers = createF01Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
