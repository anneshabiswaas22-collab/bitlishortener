import { createF10Handlers } from "@/lib/r29/ai/router/service";

const handlers = createF10Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
