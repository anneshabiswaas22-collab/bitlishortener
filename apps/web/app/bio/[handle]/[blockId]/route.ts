import { countBlockAction, getPublicBio } from "@/lib/bio/public";
import { destination, hasDestination, leadSchema } from "@/lib/bio/schema";
import { detectBot } from "@/lib/middleware/utils/detect-bot";
import { prisma } from "@/lib/prisma";
import { ratelimit } from "@/lib/upstash";
import { Prisma } from "@prisma/client";
import { ipAddress } from "@vercel/functions";

type Context = { params: Promise<{ handle: string; blockId: string }> };
const headers = { "Cache-Control": "private, no-store" };
const missing = () => new Response(null, { status: 404, headers });

async function resolveBlock(req: Request, { params }: Context) {
  const { handle, blockId } = await params;
  const page = await getPublicBio(req.headers, handle, blockId);
  const block = page?.blocks[0];
  if (!page || !block) return null;
  return {
    block,
    where: { id: block.id, pageId: page.id },
  };
}

export async function GET(req: Request, context: Context) {
  const result = await resolveBlock(req, context);
  if (!result || !hasDestination(result.block.type)) return missing();
  const { where } = result;
  const url = destination.safeParse(result.block.url);
  if (!url.success) return missing();
  const prefetch =
    req.headers.has("next-router-prefetch") ||
    [req.headers.get("purpose"), req.headers.get("sec-purpose")].some((value) =>
      value?.includes("prefetch"),
    );
  if (
    !prefetch &&
    !detectBot(req) &&
    !new URL(req.url).searchParams.has("dub-no-track")
  ) {
    if (!(await countBlockAction(prisma, where))) return missing();
  }
  return new Response(null, {
    status: 302,
    headers: { ...headers, Location: url.data },
  });
}

export async function POST(req: Request, context: Context) {
  const origin = req.headers.get("origin");
  if (
    origin &&
    (!URL.canParse(origin) || new URL(origin).host !== req.headers.get("host"))
  ) {
    return new Response(null, { status: 403, headers });
  }
  if (
    !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") || "") ||
    Number(req.headers.get("content-length")) > 2048
  ) {
    return new Response(null, { status: 400, headers });
  }
  const result = await resolveBlock(req, context);
  if (!result || result.block.type !== "LEAD") return missing();
  const { where, block } = result;
  const { success } = await ratelimit(10, "1 m").limit(
    `bio:${block.id}:${ipAddress(req) || "unknown"}`,
  );
  if (!success) return new Response(null, { status: 429, headers });
  const input = leadSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return new Response(null, { status: 422, headers });

  try {
    // Count a signup once per form. A duplicate rolls back the increment and
    // receives the same response so callers cannot probe for an email address.
    const accepted = await prisma.$transaction(async (tx) => {
      if (!(await countBlockAction(tx, where))) return false;
      await tx.bioLead.create({
        data: {
          pageId: where.pageId,
          blockId: block.id,
          blockLabel: block.title,
          email: input.data.email,
        },
      });
      return true;
    });
    if (!accepted) return missing();
  } catch (error) {
    if (
      !(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
    )
      throw error;
  }
  return new Response(null, { status: 204, headers });
}
