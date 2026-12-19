import type { WebhookTrigger } from "@/lib/webhook/types";
import leadCreated from "./lead-created.json";
import linkClicked from "./link-clicked.json";
import linkCreated from "./link-created.json";
import linkDeleted from "./link-deleted.json";
import linkUpdated from "./link-updated.json";
import saleCreated from "./sale-created.json";

export const samplePayload: Record<WebhookTrigger, any> = {
  "link.created": linkCreated,
  "link.updated": linkUpdated,
  "link.deleted": linkDeleted,
  "link.unlocked": {
    unlockId: "un_123",
    linkId: "link_123",
    mode: "EMAIL_GATE",
    email: "reader@example.com",
    provider: null,
    amount: null,
    currency: null,
    unlockedAt: "2026-01-01T00:00:00.000Z",
  },
  "link.clicked": linkClicked,
  "lead.created": leadCreated,
  "sale.created": saleCreated,
};
