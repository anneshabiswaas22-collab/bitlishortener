import { createF11Handlers } from "@/lib/r29/telemetry/otel/service";

export const dynamic = "force-dynamic";

const handlers = createF11Handlers();

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
