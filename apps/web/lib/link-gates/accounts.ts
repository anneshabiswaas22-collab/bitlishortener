import { getPlanCapabilities } from "@/lib/plan-capabilities";
import * as z from "zod/v4";
import { priceError, type GateSettings } from "./config";

const accountSchema = z.object({
  stripeSecretKey: z.string().min(1).optional(),
  razorpay: z
    .object({ keyId: z.string().min(1), keySecret: z.string().min(1) })
    .optional(),
});

// Merchant keys belong to the owner. Never fall back to the SaaS billing account.
export function gateAccount(projectId: string): z.infer<typeof accountSchema> {
  try {
    const accounts = JSON.parse(process.env.LINK_GATE_ACCOUNTS || "{}");
    const prefixed = projectId.startsWith("ws_")
      ? projectId
      : `ws_${projectId}`;
    return accountSchema.parse(accounts[prefixed] ?? accounts[projectId] ?? {});
  } catch {
    return {};
  }
}

export function gateAvailability(projectId: string) {
  const account = gateAccount(projectId);
  return {
    signing: (process.env.LINK_GATE_SECRET?.length ?? 0) >= 32,
    stripe: !!account.stripeSecretKey,
    razorpay: !!account.razorpay,
  };
}

export function gateProblem(
  input: GateSettings & {
    password?: string | null;
    url?: string;
    publicStats?: boolean;
  },
  workspace?: { id: string; plan: string },
) {
  const { gateMode, gateProvider, gateCurrency, gateAmount } = input;
  if (!gateMode && !(gateProvider || gateCurrency || gateAmount != null))
    return;
  if (!workspace || !getPlanCapabilities(workspace.plan).canGateLinks)
    return { code: "forbidden", error: "Link gates require Pro or higher." };
  const invalid = (error: string) => ({ code: "unprocessable_entity", error });
  if (
    gateMode !== "PAYWALL_GATE" &&
    (gateProvider || gateCurrency || gateAmount != null)
  )
    return invalid(
      "Remove the price and payment settings when disabling the paywall.",
    );
  if (input.password)
    return invalid("Choose either a password or an unlock gate.");
  if (!input.url || !/^https?:\/\//i.test(input.url))
    return invalid("Gated links require an HTTP or HTTPS destination.");
  if (input.publicStats)
    return invalid("Disable public link stats before enabling a gate.");
  const available = gateAvailability(workspace.id);
  if (!available.signing)
    return invalid(
      "Ask the deployment administrator to configure LINK_GATE_SECRET.",
    );
  if (gateMode === "PAYWALL_GATE") {
    const message = priceError(input);
    if (message) return invalid(message);
    if (!gateProvider || !available[gateProvider])
      return invalid(
        "This payment provider is not configured for this workspace.",
      );
  }
}
