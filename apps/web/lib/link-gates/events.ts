import { sendWorkspaceWebhook } from "@/lib/webhook/publish";
import type { LinkUnlock } from "@prisma/client";
import type { activeGate } from "./access";

export type ActiveGate = NonNullable<Awaited<ReturnType<typeof activeGate>>>;

export async function publishUnlock(link: ActiveGate, record: LinkUnlock) {
  if (!record.unlockedAt) return;
  try {
    const results = await sendWorkspaceWebhook({
      workspace: link.project,
      trigger: "link.unlocked",
      data: {
        unlockId: record.id,
        linkId: record.linkId,
        mode: record.mode,
        email: record.email,
        provider: record.provider,
        amount: record.amount,
        currency: record.currency,
        unlockedAt: record.unlockedAt.toISOString(),
      },
    });
    if (results?.some((result) => !result.ok))
      console.error("Could not enqueue all unlock webhooks", record.id);
  } catch {
    // A delivery failure must not force a purchaser to pay a second time.
    console.error("Could not enqueue unlock webhook", record.id);
  }
}
