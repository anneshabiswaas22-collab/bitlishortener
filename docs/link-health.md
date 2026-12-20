# Link health and expiration alerts

Open **Expiration & health** in the link editor to see the latest result. To use a backup, enter a different HTTP(S) URL and enable **Use this URL if the destination is down**. You can leave the expiration date blank. If you also set a date, the same backup applies after expiration under the normal expiration rules.

Pass both fields together when enabling fallback through the API.

```json
{
  "expiredUrl": "https://store.example.org/seasonal-offers",
  "fallbackOnFailure": true
}
```

Monitoring runs automatically for Pro, Business, Agency and legacy paid plans. It skips archived, disabled, expired and unowned links and disabled workspaces. It checks the primary URL. Device, country and alternate test destinations keep their own routing. An app URI can still get a reminder without an HTTP request.

The API returns `lastCheckedAt`, `lastStatusCode` and `healthStatus`. These are read-only.

| Status | Meaning | Routing while active |
| --- | --- | --- |
| `unknown` | No completed HTTP check for this destination | Normal |
| `healthy` | The destination responded without an HTTP error | Normal |
| `broken` | A confirming GET returned 4xx or 5xx | Temporary 302 to the backup when opted in |
| `unreachable` | No reliable HTTP result, including a timeout or blocked address | Normal |

Recovery restores normal routing. Changing the primary URL clears its results. Only opted-in links need a live database lookup on redirect. If the lookup fails, the workspace loses eligibility, or the result is older than 12 hours, the backup is skipped. Visitor query parameters are not copied to the backup.

## Deployment

1. Apply the additive MySQL schema changes in `apps/web/prisma/schema/link.prisma` and regenerate the Prisma client before serving traffic. Existing links start with fallback disabled.
2. Set `CRON_SECRET`. The Vercel configuration schedules `GET /api/cron/link-health` every minute. A self-hosted scheduler should call the same route with `Authorization: Bearer <CRON_SECRET>`. A missing or incorrect credential returns 401.
3. Configure `RESEND_API_KEY` and the existing notification sender for owner email. The email package also supports its existing SMTP fallback. For workspace webhooks, configure QStash and subscribe an enabled endpoint to `link.broken` and/or `link.expiring`. Existing webhook plan and permission checks still apply.
4. Watch the response counters `selected`, `checked`, `broken` and `errors`. A failed check write or alert delivery returns HTTP 500. A destination's 404 is a successful check. Repeated full batches indicate a possible backlog.

Each run selects up to 40 oldest due links with eight concurrent checks. A link becomes due after six hours. This supports up to 14,400 checks per six-hour cycle at one full batch per minute. A backlog can delay checks and reminders. Each HEAD request has a 3.5-second budget across up to five redirects. An error or failed request gets one GET retry after 200 ms. Both use the Node safe fetch client, which validates addresses at connection time. Response bodies are discarded.

## Notification behavior

- Owners receive a broken-link alert once per outage. A healthy check rearms it. A timeout alone does not trigger a broken-link alert.
- The next check within 72 hours of expiration sends a reminder for that expiration timestamp. Both alerts can apply at once.
- Webhook data includes `linkId`, `shortLink`, `lastCheckedAt`, `lastStatusCode`, `healthStatus` and `expiresAt`. Destinations, passwords and visitor details are omitted.
- A conditional write discards results when a competing run has already committed, or the link was edited, transferred, disabled or expired during the probe. Email and webhook acknowledgments are recorded independently. Failed channels retry at the next eligible check while the condition persists. Delivery can repeat if an acknowledgment is lost or only some endpoints accepted the webhook.

## Local verification

From `apps/web`, run `pnpm test run tests/link-health --no-file-parallelism`. The MySQL suite requires an empty disposable local database named `bitli10_health_<suffix>`. Set both `DATABASE_URL` and `HEALTH_TEST_DATABASE_URL` to that database, run `pnpm prisma:push`, then run the same tests. Without `HEALTH_TEST_DATABASE_URL` the database suite is skipped. Tests mock destination requests, email delivery and QStash.
