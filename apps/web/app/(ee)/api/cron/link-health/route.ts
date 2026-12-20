import { checkLinkHealth } from "@/lib/cron/link-health";
import { timingSafeCompare } from "@/lib/webhook/timing-safe-compare";

export const dynamic = "force-dynamic";

// Verify on self-hosted deployments as well as on Vercel. No caller-supplied
// URLs or workspace IDs are accepted.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (
    !secret ||
    !timingSafeCompare(req.headers.get("authorization"), `Bearer ${secret}`)
  ) {
    return new Response("Unauthorized", { status: 401 });
  }
  const result = await checkLinkHealth();
  return Response.json(result, { status: result.errors ? 500 : 200 });
}
