import { createF09Handlers } from "@/lib/r29/auth/rebac/service";

const handlers = createF09Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
