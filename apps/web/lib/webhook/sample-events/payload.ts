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
  "link.broken": {
    linkId: linkCreated.id,
    shortLink: linkCreated.shortLink,
    healthStatus: "broken",
    lastCheckedAt: "2026-02-01T10:00:00.000Z",
    lastStatusCode: 404,
    expiresAt: null,
  },
  "link.expiring": {
    linkId: linkCreated.id,
    shortLink: linkCreated.shortLink,
    healthStatus: "healthy",
    lastCheckedAt: "2026-02-01T10:00:00.000Z",
    lastStatusCode: 200,
    expiresAt: "2026-02-03T10:00:00.000Z",
  },
  "link.clicked": linkClicked,
  "lead.created": leadCreated,
  "sale.created": saleCreated,
};
