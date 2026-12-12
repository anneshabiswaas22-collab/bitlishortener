# Analytics storage

BitliShortener defaults to Tinybird. To run analytics on your own PostgreSQL 16 or later database, set `ANALYTICS_PROVIDER=postgres` on every web and worker instance. Keep `DATABASE_URL` and `PLANETSCALE_DATABASE_URL` pointed at the application’s MySQL database. The two stores use separate schemas and credentials. Existing Redis, queue, authentication and application configuration still apply.

Both providers use the same analytics API, permissions, click quota checks, and history limits. Free includes 30 days, Pro includes one year, and Business and higher plans have full available history. The provider is a deployment setting. Requests cannot change it.

## Local Compose

From `apps/web`, prepare the app environment in `.env` using `.env.example`. Generate a random password with `openssl rand -hex 32`. Replace both occurrences of `HEX_PASSWORD` below with that value.

```dotenv
ANALYTICS_PROVIDER=postgres
ANALYTICS_POSTGRES_PASSWORD=HEX_PASSWORD
ANALYTICS_DATABASE_URL=postgresql://analytics:HEX_PASSWORD@127.0.0.1:5432/analytics
```

Start the analytics database and apply the schema in one command.

```sh
docker compose --profile analytics up -d analytics-migrate
```

The migration service waits for Postgres and exits successfully after applying `prisma/analytics/postgres.sql`. It can run again on existing volumes. Check its exit code with `docker compose --profile analytics ps -a`. If port 5432 is occupied, set `ANALYTICS_POSTGRES_PORT` and update the host URL to match. For a stock local development stack, include `ps-mysql planetscale-proxy mailhog` after `analytics-migrate`. Start your local web server with its usual command.

## VPS Compose

Configure `.env` as above, including the public deployment URLs, auth secrets, Redis and an initialized MySQL database reachable **from the container**. A loopback address inside the container refers to that container. With Docker Compose v2 and BuildKit, deploy the web app, Postgres and schema together.

```sh
docker compose --profile analytics up -d --build analytics-web
```

Use the explicit service name on a VPS to keep the development MySQL and mail services off. The web container connects to `analytics-db:5432` automatically. Point your TLS reverse proxy at `127.0.0.1:8888`. Both published ports bind to loopback. Compose mounts the web environment as a build secret. Rebuild without cache if you change build-time public URLs.

Vercel supplies geography automatically. On a VPS, configure a trusted proxy to **overwrite** `X-Analytics-Country` on every request with a two-letter country code from its geolocation service. Set `ANALYTICS_TRUST_COUNTRY_HEADER=1` only when direct clients cannot set this header. Otherwise Postgres records unknown geography, which contributes to totals but is omitted from country rankings.

## Existing installations

For a managed Postgres instance, skip Compose and apply the SQL with `psql "$ANALYTICS_DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/analytics/postgres.sql`. The runtime role needs schema usage and table read/write access. The application uses a pool of up to five connections per Node process and a 30-second statement timeout.

Before switching traffic, run `pnpm analytics:sync-links` with both database URLs configured. With the Compose web service, use `docker compose --profile analytics exec analytics-web pnpm analytics:sync-links`. This imports existing link, domain, folder, tenant and tag dimensions in batches. Subsequent create, update and delete operations keep those dimensions current.

Historical Tinybird events stay in Tinybird. There is no dual write or automatic fallback between providers. To switch back, restore the Tinybird URL and key, set `ANALYTICS_PROVIDER=tinybird` and restart all instances with that setting. The optional Compose web service explicitly selects Postgres, so remove its provider override before switching back.

Back up the Postgres volume and set a retention policy for analytics events, API request logs and webhook deliveries. The payloads can contain personal data. Avoid deleting the volume during routine updates.

## Verify the adapter

Create a **disposable** local database named `bitli_analytics_test` on PostgreSQL 16+. The integration suite truncates its analytics tables. With the workspace packages built and Prisma client generated, run from `apps/web`.

```sh
ANALYTICS_TEST_DATABASE_URL=postgresql://analytics:HEX_PASSWORD@127.0.0.1:5432/bitli_analytics_test \
  pnpm exec vitest run --no-file-parallelism tests/analytics/postgres
```

The suite replays the repository’s v4 Tinybird results through the Tinybird client and compares Postgres totals, zero-filled time series, countries, devices, referrers and rendered dashboard SVG. It also checks workspace isolation, plan limits, attribution, duplicate deliveries, conversions, customer deletion, usage and logs.

The reference rows come from running the click nodes in `packages/tinybird/pipes` locally against `tests/analytics/postgres/clicks.json`. To regenerate them in an isolated Python environment with `chdb==2.1.1` and `tornado==6.6.2`, run `python tests/analytics/postgres/reference.py`. The tests do not send traffic to a hosted Tinybird account.
