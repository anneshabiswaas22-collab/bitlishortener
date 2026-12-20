import { createF05Handlers } from "@/lib/r29/core/affiliate/service";

const handlers = createF05Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
