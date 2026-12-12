# Workspace subscriptions

Configure one or more gateways in the web app environment. Set the public app domain before building. Existing Stripe subscriptions continue using their original billing and webhook routes. Before enabling checkout on an existing deployment, let outstanding legacy checkout sessions expire or complete. Apply the Prisma schema before deploying the app.

## Prices and credentials

Create recurring prices in each merchant account and map them to workspace tiers with `BILLING_PRICES`. Each price must represent one month or one year. Keep mappings for prices already used by subscriptions. The billing settings page fetches the price and currency from the provider. An example catalog follows.

```json
{
  "stripe": {
    "pro_monthly": "price_example",
    "agency_yearly": "price_annual_example"
  },
  "razorpay": { "pro_monthly": "plan_example" },
  "paddle": { "business_yearly": "pri_example" }
}
```

| Gateway        | Configuration                                                                                                  | Hosted checkout                                                                                                                                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stripe         | `STRIPE_SECRET_KEY` and `BILLING_STRIPE_WEBHOOK_SECRET`                                                        | Configure recurring Stripe Billing prices. Keep the existing legacy endpoint and its signing secret.                                                                                                                          |
| Razorpay       | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`                                            | Enable Subscriptions and applicable card and UPI mandates in the Indian merchant account. The checkout link expires after 24 hours. The mandate covers up to 120 monthly or 10 yearly cycles.                                 |
| Paddle Billing | `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `NEXT_PUBLIC_PADDLE_ENVIRONMENT` | Approve the app domain and set its `/billing/paddle` page as the default payment link. Use sandbox credentials and `sandbox` together, or live credentials and `production` together. Rebuild after changing public settings. |

Select API permissions for reading prices and invoices and creating, reading and changing subscriptions or transactions. Use credentials, prices and webhook destinations from the same environment.

## Webhooks

Register the following HTTPS endpoints on your deployment. Subscribe to all subscription lifecycle notifications.

| Gateway  | Endpoint                         | Additional events                                                                                          |
| -------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Stripe   | `/api/billing/webhooks/stripe`   | `checkout.session.completed`, `checkout.session.expired`                                                   |
| Razorpay | `/api/billing/webhooks/razorpay` | Subscription activation, charge, update, payment pending, halt, pause, resume, completion and cancellation |
| Paddle   | `/api/billing/webhooks/paddle`   | `transaction.completed`, `transaction.canceled`                                                            |

A signed notification causes the app to read the current subscription from the provider and update the workspace. Active subscriptions receive the purchased limits. Trials use the existing trial limits. Pending, paused, past-due and ended subscriptions use Free limits. An end-of-period cancellation retains paid access until the provider ends it. No links or members are removed by a downgrade.

| Tier     | Seats | New links per month |
| -------- | ----: | ------------------: |
| Free     |     1 |                  25 |
| Pro      |     3 |               1,000 |
| Business |    10 |              10,000 |
| Agency   |    20 |              50,000 |

Yearly subscriptions pool 12 months of links, tracked events and AI usage. Seat limits apply throughout the subscription.

Stripe and Paddle changes can incur an immediate prorated charge. Razorpay plan changes are requested for the next cycle. If a mandate does not support changing plans, schedule cancellation and open the new checkout after the subscription ends. Subscription receipts are available under **Settings → Billing → Invoice history**.

## Local verification

From `apps/web`, point `DATABASE_URL` and `BILLING_TEST_DATABASE_URL` at a disposable MySQL-compatible database, run `pnpm prisma:push`, then `pnpm exec vitest run --no-file-parallelism tests/billing`. The database suite uses signed fixture events and simulated provider responses. Run `pnpm build` at the repository root for the production build.
