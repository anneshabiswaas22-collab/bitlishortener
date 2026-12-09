import * as z from "zod/v4";

const phone = z
  .string()
  .trim()
  .max(40)
  .transform((value) => value.replace(/[ ().-]/g, "").replace(/^00/, "+"))
  .pipe(
    z
      .string()
      .regex(
        /^\+[1-9]\d{6,14}$/,
        "Include the country code, for example +91 98765 43210.",
      ),
  );

const upiAmount = z
  .string()
  .trim()
  .regex(
    /^(?:|(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?)$/,
    "Enter a rupee amount with up to two decimal places.",
  )
  .refine(
    (value) => !value || Number(value) > 0,
    "The amount must be positive.",
  );

const placeId = /^[A-Za-z0-9_-]+$/;

function googleReviewDestination(input: string): URL | undefined {
  // Place IDs are opaque. Also accept the review link copied from a Business Profile.
  let id: string | null = input;
  if (!placeId.test(input)) {
    const url = URL.canParse(input) ? new URL(input) : null;
    if (
      !url ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    )
      return;
    if (
      url.hostname === "g.page" &&
      /^\/r\/[\w-]+\/review\/?$/.test(url.pathname)
    ) {
      return new URL(url.origin + url.pathname);
    }
    if (
      url.hostname !== "search.google.com" ||
      url.pathname !== "/local/writereview"
    )
      return;
    id = url.searchParams.get("placeid");
  }
  if (!id || !placeId.test(id)) return;
  const destination = new URL("https://search.google.com/local/writereview");
  destination.searchParams.set("placeid", id);
  return destination;
}

export const businessTemplateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("whatsapp"),
    phone,
    message: z.string().trim().max(1000).optional(),
  }),
  z.object({
    kind: z.literal("upi"),
    vpa: z
      .string()
      .trim()
      .max(255)
      .regex(
        /^[a-z0-9][a-z0-9._-]+@[a-z][a-z0-9]+$/i,
        "Enter a UPI ID such as shop@bank.",
      ),
    payee: z.string().trim().min(1, "Enter the payee name.").max(100),
    amount: upiAmount.optional(),
  }),
  z.object({
    kind: z.literal("google-review"),
    place: z
      .string()
      .trim()
      .max(1500)
      .transform((input, ctx) => {
        const destination = googleReviewDestination(input);
        if (destination) return destination;
        ctx.addIssue({
          code: "custom",
          message: "Enter a Google Place ID or a Google review link.",
        });
        return z.NEVER;
      }),
  }),
]);

export type BusinessTemplateKind = z.input<
  typeof businessTemplateSchema
>["kind"];

export function buildBusinessDestination(input: unknown) {
  const template = businessTemplateSchema.parse(input);
  let destination: URL;
  switch (template.kind) {
    case "whatsapp":
      destination = new URL(`https://wa.me/${template.phone.slice(1)}`);
      if (template.message)
        destination.searchParams.set("text", template.message);
      break;
    case "upi":
      destination = new URL("upi://pay");
      destination.searchParams.set("pa", template.vpa);
      destination.searchParams.set("pn", template.payee);
      destination.searchParams.set("cu", "INR");
      if (template.amount) destination.searchParams.set("am", template.amount);
      break;
    case "google-review":
      destination = template.place;
      break;
  }

  destination.searchParams.set("utm_source", "bitlishortener");
  destination.searchParams.set("utm_medium", "shortlink");
  destination.searchParams.set("utm_campaign", template.kind);
  return destination.href.replace(/\+/g, "%20");
}
