import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export function completedUnlocks(
  projectId: string,
  leadsOnly = false,
): Prisma.LinkUnlockWhereInput {
  return {
    projectId,
    // Never disclose a previous owner's leads after a transfer.
    link: { projectId },
    unlockedAt: { not: null },
    ...(leadsOnly && { mode: "EMAIL_GATE" }),
  };
}

function row(values: (string | number | null | undefined)[]) {
  return (
    values
      .map((value) => {
        const text = String(value ?? "");
        const prefix = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(text)
          ? "'"
          : "";
        return `"${prefix}${text.replaceAll('"', '""')}"`;
      })
      .join(",") + "\r\n"
  );
}

export function unlockCsv(projectId: string, leadsOnly: boolean) {
  const encoder = new TextEncoder();
  let after: string | undefined;
  const batchSize = 500;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          row([
            "Unlock ID",
            "Link ID",
            "Short link",
            "Email",
            "Mode",
            "Provider",
            "Amount (minor units)",
            "Currency",
            "Payment ID",
            "Unlocked at (UTC)",
          ]),
        ),
      );
    },
    async pull(controller) {
      const records = await prisma.linkUnlock.findMany({
        where: {
          ...completedUnlocks(projectId, leadsOnly),
          ...(after && { id: { gt: after } }),
        },
        select: {
          id: true,
          linkId: true,
          link: { select: { shortLink: true } },
          email: true,
          mode: true,
          provider: true,
          amount: true,
          currency: true,
          paymentId: true,
          unlockedAt: true,
        },
        orderBy: { id: "asc" },
        take: batchSize,
      });
      const output = records
        .map((record) =>
          row([
            record.id,
            record.linkId,
            record.link.shortLink,
            record.email,
            record.mode,
            record.provider,
            record.amount,
            record.currency,
            record.paymentId,
            record.unlockedAt?.toISOString(),
          ]),
        )
        .join("");
      if (output) controller.enqueue(encoder.encode(output));
      after = records.at(-1)?.id;
      if (records.length < batchSize) controller.close();
    },
  });
}
