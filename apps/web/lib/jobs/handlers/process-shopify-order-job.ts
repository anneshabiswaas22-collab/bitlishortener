import { captureWebhookLog } from "@/lib/api-logs/capture-webhook-log";
import { logger } from "@/lib/axiom/server";
import {
  RetryableShopifyOrderError,
  ShopifyError,
} from "@/lib/integrations/shopify/error";
import { processShopifyOrder } from "@/lib/integrations/shopify/process-order";
import { shopifyOrderSchema } from "@/lib/integrations/shopify/schema";
import { prisma } from "@/lib/prisma";
import { serializeError } from "@dub/utils";
import * as z from "zod/v4";
import { defineJob } from "../index";

const inputSchema = z.object({
  order: shopifyOrderSchema,
  clickId: z.string().nullable(),
  workspaceId: z.string(),
});

// Process the Shopify order
export const processShopifyOrderJob = defineJob({
  name: "process-shopify-order-job",
  schema: inputSchema,
  async handle({ workspaceId, clickId, order }) {
    const startTime = Date.now();

    const workspace = await prisma.project.findUniqueOrThrow({
      where: {
        id: workspaceId,
      },
      select: {
        id: true,
        webhookEnabled: true,
      },
    });

    const requestLog = {
      workspaceId: workspace.id,
      method: "POST",
      path: "/shopify/integration/webhook" as const,
      requestBody: order,
      userAgent: "Shopify Order Job",
    };

    // A logging failure must not change whether the job is acknowledged.
    const logOutcome = (statusCode: number, responseBody: unknown) =>
      Promise.allSettled([
        captureWebhookLog({
          ...requestLog,
          statusCode,
          duration: Date.now() - startTime,
          responseBody,
        }),
        logger.flush(),
      ]);

    let result: Awaited<ReturnType<typeof processShopifyOrder>>;
    try {
      result = await processShopifyOrder({
        order,
        workspace,
        clickId,
      });
    } catch (error) {
      await logOutcome(
        error instanceof ShopifyError ? 400 : 500,
        serializeError(error),
      );

      // Retry failures identified before writing customer or sale data.
      if (error instanceof RetryableShopifyOrderError) {
        throw error;
      }
      return;
    }

    await logOutcome(200, result);
  },
});
