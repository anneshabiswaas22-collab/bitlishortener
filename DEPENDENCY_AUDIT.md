# BitliShortener dependency audit

The 10 `package.json` manifests and `pnpm-workspace.yaml` contain zero direct Git or GitHub URL package dependencies. Workspace packages use `workspace:*`; third-party packages come from the npm registry. Repository and issue URLs in package metadata are informational.

The root `LICENSE.md` covers the open-source code and identifies Enterprise Edition directories. `apps/web/app/(ee)/LICENSE.md` contains the separate commercial terms. Both files are preserved. Enterprise Edition code also appears under `apps/web/app/app.dub.co/(dashboard)/[slug]/(ee)` as listed in the root license. The root license retains its original upstream links as part of its unchanged legal text.

## Services for self-hosting

| Service                | Use                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| MySQL and Prisma       | Required for application data and Prisma schema generation. The local Compose file supplies MySQL and a PlanetScale-compatible HTTP proxy. |
| Redis or Upstash Redis | Required for caching, rate limits, and several application flows. Local development needs a Redis REST-compatible endpoint.                |
| Tinybird               | Required for analytics features.                                                                                                           |
| Resend or SMTP         | Required for email sign-in and notifications. The local Compose file supplies MailHog for SMTP testing.                                    |
| Stripe                 | Optional for billing and paid plans.                                                                                                       |
| Vercel or Cloudflare   | Optional for deployment and domain or edge integrations. Configure the corresponding API credentials only for the features used.           |

QStash supports background jobs and requires its own endpoint and credentials when those jobs are enabled. The application also has optional OAuth, object storage, and other integrations documented in `apps/web/.env.example`.

Set `NEXT_PUBLIC_HOME_DOMAIN`, `NEXT_PUBLIC_APP_DOMAIN`, `NEXT_PUBLIC_API_DOMAIN`, and `NEXT_PUBLIC_SHORT_DOMAIN` for the deployment. Set `NEXT_PUBLIC_APP_NAME` to override the default name. `NEXT_PUBLIC_ANALYTICS_SCRIPT_URL` selects a hosted analytics script, including its source for the Next.js proxy route. `NEXT_PUBLIC_STATUS_URL` enables the status badge and supplies its summary endpoint. With that setting absent, the badge makes no status request.
