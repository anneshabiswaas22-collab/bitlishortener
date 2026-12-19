import { decodeLinkIfCaseSensitive } from "@/lib/api/links/case-sensitivity";
import { CHECK_INTERVAL_MS, EXPIRY_WINDOW_MS } from "@/lib/api/links/health";
import { LINK_MONITORING_PLANS } from "@/lib/plan-capabilities";
import { prisma } from "@/lib/prisma";
import { sendWorkspaceWebhook } from "@/lib/webhook/publish";
import { healthWebhookEventSchema } from "@/lib/webhook/schemas";
import { sendBatchEmail } from "@dub/email";
import LinkHealthAlert from "@dub/email/templates/link-health-alert";
import { LEGAL_WORKSPACE_ID } from "@dub/utils";
import { Prisma } from "@prisma/client";
import { probeLink, type ProbeResult } from "./probe-link";

const BATCH_SIZE = 40;
const CONCURRENCY = 8;

const select = {
  id: true,
  projectId: true,
  url: true,
  shortLink: true,
  domain: true,
  key: true,
  expiresAt: true,
  lastCheckedAt: true,
  brokenEmailSent: true,
  brokenWebhookSent: true,
  expiryEmailSentFor: true,
  expiryWebhookSentFor: true,
} satisfies Prisma.LinkSelect;
type Candidate = Prisma.LinkGetPayload<{ select: typeof select }>;

// This compare-and-set is also the claim for sending alerts. No DB locks
// during network I/O. Do not bump updatedAt (the user's last edit time).
async function storeResult(
  link: Candidate,
  checkedAt: Date,
  result: ProbeResult,
) {
  return prisma.$executeRaw`
    UPDATE Link l JOIN Project p ON p.id = l.projectId
    SET l.lastCheckedAt = ${checkedAt}, l.healthStatus = ${result.healthStatus},
        l.lastStatusCode = ${result.lastStatusCode},
        l.brokenEmailSent = IF(${result.healthStatus} = 'healthy', 0, l.brokenEmailSent),
        l.brokenWebhookSent = IF(${result.healthStatus} = 'healthy', 0, l.brokenWebhookSent)
    WHERE l.id = ${link.id} AND l.projectId = ${link.projectId}
      AND p.plan IN (${Prisma.join(LINK_MONITORING_PLANS)}) AND p.disabledAt IS NULL
      AND l.archived = 0 AND l.disabledAt IS NULL
      AND BINARY l.url = ${link.url} AND BINARY l.shortLink = ${link.shortLink}
      AND l.lastCheckedAt <=> ${link.lastCheckedAt} AND l.expiresAt <=> ${link.expiresAt}
      AND (l.expiresAt IS NULL OR l.expiresAt > ${checkedAt})
  `;
}

async function notify(link: Candidate, checkedAt: Date, result: ProbeResult) {
  const broken = result.healthStatus === "broken";
  const expiring =
    link.expiresAt &&
    link.expiresAt.getTime() - checkedAt.getTime() <= EXPIRY_WINDOW_MS;
  const events = [
    {
      trigger: "link.broken" as const,
      email: broken && !link.brokenEmailSent,
      webhook: broken && !link.brokenWebhookSent,
      message: `The destination returned HTTP ${result.lastStatusCode} at ${checkedAt.toUTCString()}.`,
    },
    {
      trigger: "link.expiring" as const,
      email:
        expiring &&
        link.expiryEmailSentFor?.getTime() !== link.expiresAt?.getTime(),
      webhook:
        expiring &&
        link.expiryWebhookSentFor?.getTime() !== link.expiresAt?.getTime(),
      message: `Your short link expires on ${link.expiresAt?.toUTCString()}.`,
    },
  ].filter((event) => event.email || event.webhook);

  if (!events.length || !link.projectId) return 0;
  const workspace = await prisma.project.findFirst({
    where: {
      id: link.projectId,
      disabledAt: null,
      plan: { in: LINK_MONITORING_PLANS },
    },
    select: {
      id: true,
      slug: true,
      webhookEnabled: true,
      users: {
        where: {
          role: "owner",
          user: { isMachine: false, email: { not: null } },
        },
        select: { user: { select: { email: true } } },
      },
    },
  });
  if (!workspace) return 0;

  const data = healthWebhookEventSchema.parse({
    linkId: link.id,
    shortLink: decodeLinkIfCaseSensitive(link).shortLink,
    lastCheckedAt: checkedAt.toISOString(),
    ...result,
    expiresAt: link.expiresAt?.toISOString() ?? null,
  });
  const recipients = workspace.users.map(({ user }) => user.email!);
  const deliveries: Promise<unknown>[] = [];
  for (const event of events) {
    const expiry = event.trigger === "link.expiring";
    if (event.email && recipients.length) {
      deliveries.push(
        sendBatchEmail(
          recipients.map((email) => ({
            to: email,
            variant: "notifications",
            subject: expiry
              ? "Your short link expires soon"
              : "Your link destination returned an error",
            react: LinkHealthAlert({
              email,
              workspaceSlug: workspace.slug,
              shortLink: data.shortLink,
              message: event.message,
              expiring: expiry,
            }),
          })),
        ).then((response) => {
          if (response.error || !response.data)
            throw new Error("Link alert email failed");
          return prisma.$executeRaw`UPDATE Link SET ${
            expiry
              ? Prisma.sql`expiryEmailSentFor = ${link.expiresAt}`
              : Prisma.sql`brokenEmailSent = 1`
          }
          WHERE id = ${link.id} AND lastCheckedAt = ${checkedAt}`;
        }),
      );
    }
    if (event.webhook && workspace.webhookEnabled) {
      deliveries.push(
        sendWorkspaceWebhook({ trigger: event.trigger, workspace, data }).then(
          (results) => {
            if (results?.some((item) => !item.ok))
              throw new Error("Link alert webhook failed");
            return prisma.$executeRaw`UPDATE Link SET ${
              expiry
                ? Prisma.sql`expiryWebhookSentFor = ${link.expiresAt}`
                : Prisma.sql`brokenWebhookSent = 1`
            }
          WHERE id = ${link.id} AND lastCheckedAt = ${checkedAt}`;
          },
        ),
      );
    }
  }
  const outcomes = await Promise.allSettled(deliveries);
  return outcomes.filter((outcome) => outcome.status === "rejected").length;
}

export async function checkLinkHealth() {
  const now = Date.now();
  const links = await prisma.link.findMany({
    where: {
      archived: false,
      disabledAt: null,
      project: {
        id: { not: LEGAL_WORKSPACE_ID },
        disabledAt: null,
        plan: { in: LINK_MONITORING_PLANS },
      },
      AND: [
        {
          OR: [
            { lastCheckedAt: null },
            { lastCheckedAt: { lte: new Date(now - CHECK_INTERVAL_MS) } },
          ],
        },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(now) } }] },
        // A non-web destination can still need an expiration reminder.
        {
          OR: [
            { url: { startsWith: "https://" } },
            { url: { startsWith: "http://" } },
            { expiresAt: { lte: new Date(now + EXPIRY_WINDOW_MS) } },
          ],
        },
      ],
    },
    orderBy: [{ lastCheckedAt: "asc" }, { id: "asc" }],
    take: BATCH_SIZE,
    select,
  });

  const counts = { selected: links.length, checked: 0, broken: 0, errors: 0 };
  for (let i = 0; i < links.length; i += CONCURRENCY) {
    await Promise.all(
      links.slice(i, i + CONCURRENCY).map(async (link) => {
        try {
          const result = await probeLink(link.url);
          const checkedAt = new Date();
          if (!(await storeResult(link, checkedAt, result))) return;
          counts.checked++;
          if (result.healthStatus === "broken") counts.broken++;
          const failures = await notify(link, checkedAt, result);
          counts.errors += failures;
        } catch {
          console.error("Link monitoring failed for link", link.id);
          counts.errors++;
        }
      }),
    );
  }
  return counts;
}
