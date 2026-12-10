import { providers, type Provider } from "@/lib/billing/catalog";
import { notification } from "@/lib/billing/notifications";
import { reconcile } from "@/lib/billing/subscriptions";
export async function POST(
  req: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const provider = (await params).provider as Provider;
  if (!providers.includes(provider)) return new Response(null, { status: 404 });
  let notice;
  try {
    notice = notification(provider, await req.text(), req.headers);
  } catch {
    return new Response("Invalid notification", { status: 400 });
  }
  if (notice) await reconcile(provider, notice);
  return new Response(null, { status: 204 });
}
