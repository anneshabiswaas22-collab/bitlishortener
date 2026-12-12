import * as z from "zod/v4";
import { handlePattern } from "./handle";

export const themes = ["Iris", "Clay", "Forest", "Midnight"] as const;
export const blockTypes = ["LINK", "SOCIAL", "HEADER", "LEAD"] as const;
export const maxBlocks = 40;

export const destination = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  }, "Use a full HTTP or HTTPS address without credentials.")
  .transform((value) => new URL(value).href);

export const hasDestination = (type: string) =>
  type === "LINK" || type === "SOCIAL";

const blockSchema = z
  .strictObject({
    id: z
      .string()
      .regex(/^[a-z0-9]{1,40}$/)
      .optional(),
    type: z.enum(blockTypes),
    title: z.string().trim().min(1, "Give every block a title.").max(100),
    url: destination.nullable(),
  })
  .refine(
    (block) => hasDestination(block.type) === !!block.url,
    "Only links and social profiles need a URL.",
  );

export const bioSchema = z
  .strictObject({
    name: z.string().trim().min(1, "Add your display name.").max(80),
    bio: z.string().trim().max(280),
    handle: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        handlePattern,
        "Start the handle with a letter or number. Use up to 40 letters, numbers, underscores or hyphens.",
      ),
    domainId: z.string().min(1).max(191).nullable(),
    theme: z.enum(themes),
    rounded: z.boolean(),
    published: z.boolean(),
    blocks: z.array(blockSchema).max(maxBlocks),
  })
  .refine(
    (page) => !page.published || (page.domainId && page.blocks.length),
    "Choose a verified domain and add a block to publish.",
  )
  .refine(({ blocks }) => {
    const ids = blocks.flatMap((block) => (block.id ? [block.id] : []));
    return new Set(ids).size === ids.length;
  }, "Each saved block can occur only once.");

export const versionSchema = z.number().int().positive();
export const updateSchema = bioSchema.safeExtend({ version: versionSchema });
export const leadSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
export type BioInput = z.infer<typeof bioSchema>;
export type BlockInput = BioInput["blocks"][number];
export type DomainOption = { id: string; slug: string };
export type PageSummary = Pick<
  BioInput,
  "handle" | "name" | "published" | "domainId"
> & { id: string };
export type SavedPage = Omit<BioInput, "blocks"> & {
  id: string;
  version: number;
  blocks: (BlockInput & { id: string; clicks: number })[];
  _count: { leads: number };
};
