# Selling or collecting email for link access

## Deployment

1. Deploy the Prisma schema before the application. Review the database changes and run `pnpm prisma:push` from `apps/web` on the intended MySQL database. The new fields on existing links are nullable. Ordinary links remain open.
2. Set `LINK_GATE_SECRET` to the same random server secret of at least 32 characters on every app and middleware instance. Generate a value with `openssl rand -hex 32`. Rotating this key invalidates active unlocks and pending checkout cookies.
3. To accept payments, set `LINK_GATE_ACCOUNTS` in the server secret store. Map the workspace ID from Settings to the creator’s merchant credentials. Either provider may be omitted. Start with test credentials.

```json
{
  "ws_example": {
    "stripeSecretKey": "sk_test_example",
    "razorpay": { "keyId": "rzp_test_example", "keySecret": "example" }
  }
}
```

Use an HTTPS short domain that routes GET and POST requests to the app, passes the original host and origin, and respects private, no-store responses. The app needs database access from Node middleware, the existing Redis rate limiter, and outbound access to the chosen checkout API. Each short-link lookup checks the indexed domain and key in MySQL before cache use so an old public cache entry cannot bypass a gate. Invalidate any previously cached public redirects at your CDN when converting existing links.

## Creator workflow

On Pro or higher, open a link’s **Access** menu. Choose **Email to unlock** or **One-time payment**. For a payment, choose a connected provider, currency and price. Save access, then save the link. Gates require an HTTP(S) destination and cannot be combined with password protection or public link stats. Choosing **Anyone with the link** removes the restriction. A disabled, expired or downgraded gated link stays blocked.

The link API accepts `gateMode` set to `EMAIL_GATE` or `PAYWALL_GATE`. A paywall also requires `gateAmount` as an integer in minor units from 100 to 99999999, `gateProvider` set to `stripe` or `razorpay`, and `gateCurrency` set to `USD` or `INR`. Razorpay uses INR. Clear all payment fields with `null` when switching to email and clear the mode as well when removing the gate. The workspace’s merchant account handles the one-time sale. There is no platform fee or fallback to subscription billing credentials.

The visitor supplies an email address. Email gates collect a lead without verifying mailbox ownership. For a purchase, return from the hosted checkout to the same browser within an hour. The server checks the saved order and provider payment record, including amount and currency, and verifies the Razorpay callback signature. The browser receives a signed, HTTP-only cookie for 15 minutes. The original short URL checks the cookie before redirecting. Changing the destination, owner or price invalidates access.

This gate controls disclosure of the destination. Anyone who has already received the destination can share it. Use expiring or authenticated file URLs when the content itself must remain private. Abandoned checkouts remain pending. If a buyer paid but lost the original browser or missed the return window, verify the sale with the merchant before arranging access or a refund.

## Leads, unlocks and delivery

Owners can open **Insights → Link unlocks** to download email leads or all completed unlocks. CSV exports include visitor email and payment references. Treat them as sensitive. Pending attempts are excluded, and transferred links do not expose the previous workspace’s records. Deleting a link through Prisma removes its unlock records.

Where workspace webhooks are enabled, subscribe to `link.unlocked` under **Settings → Webhooks**. The existing signed webhook delivery path receives `unlockId`, `linkId`, `mode`, `email`, `provider`, `amount`, `currency` and `unlockedAt`. Use `unlockId` for deduplication. Repeat email submissions for the same link configuration restore access without another lead or event. A queue failure is logged without revoking access.

## Local verification

From `apps/web`, set `DATABASE_URL` and `GATE_TEST_DATABASE_URL` to the same disposable local MySQL database. Run `pnpm prisma:push`, then `pnpm run test run tests/link-gates --no-file-parallelism`. Without the test database variable the database suite is skipped. Provider requests and outbound webhook delivery are mocked. Use merchant test mode for an additional hosted checkout check before enabling live payments.
