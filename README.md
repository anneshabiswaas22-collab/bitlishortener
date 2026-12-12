<h3 align="center">BitliShortener</h3>

<p align="center">
    The open-source link attribution platform.
    <br />
    <a href="#introduction"><strong>Introduction</strong></a> ·
    <a href="#tech-stack"><strong>Tech Stack</strong></a> ·
    <a href="#self-hosting"><strong>Self-hosting</strong></a> ·
    <a href="#contributing"><strong>Contributing</strong></a>
</p>

<p align="center">
  <a href="https://news.ycombinator.com/item?id=32939407"><img src="https://img.shields.io/badge/Hacker%20News-255-%23FF6600" alt="Hacker News"></a>
  <a href="https://github.com/anneshabiswaas22-collab/bitlishortener/blob/main/LICENSE.md">
    <img src="https://img.shields.io/github/license/anneshabiswaas22-collab/bitlishortener?label=license&logo=github&color=f80&logoColor=fff" alt="License" />
  </a>
</p>

<br/>

## Introduction

This standalone fork is based on upstream commit 6b463b4bdd9ed2fd9aa416f67b5b77d317b1471e. It was modified on November 26, 2026 to update repository metadata, configure standalone CI, and correct formatting and one type declaration.

BitliShortener is an open-source platform for short links and conversion tracking.

## Tech Stack

- [Next.js](https://nextjs.org/) – framework
- [TypeScript](https://www.typescriptlang.org/) – language
- [Tailwind](https://tailwindcss.com/) – CSS
- [Prisma](https://www.prisma.io/) – ORM
- [Upstash](https://upstash.com/) – redis
- [Tinybird](https://tinybird.com/) or [PostgreSQL](apps/web/ANALYTICS.md) – analytics
- [PlanetScale](https://planetscale.com/) – database
- [NextAuth.js](https://next-auth.js.org/) – auth
- [BoxyHQ](https://boxyhq.com/enterprise-sso) – SAML/SSO
- [Turborepo](https://turbo.build/repo) – monorepo
- [Stripe](https://stripe.com/) – payments
- [Resend](https://resend.com/) – emails
- [Vercel](https://vercel.com/) – deployments

## Self-Hosting

For the optional Postgres analytics backend, see [Compose deployment and migration instructions](apps/web/ANALYTICS.md).

You can self-host BitliShortener for greater control over your data and design. [Read this guide](https://dub.co/docs/self-hosting/guide) to learn more.

## Contributing

We love our contributors! Here's how you can contribute:

- [Open an issue](https://github.com/anneshabiswaas22-collab/bitlishortener/issues) if you believe you've encountered a bug.
- Clone this repository and follow the [local development guide](https://dub.co/docs/local-development) to get your local dev environment set up.
- Make a [pull request](https://github.com/anneshabiswaas22-collab/bitlishortener/pulls) to add new features/make quality-of-life improvements/fix bugs.

```bash
git clone https://github.com/anneshabiswaas22-collab/bitlishortener.git
cd bitlishortener
```

### Recommended Versions

| Package | Version  |
| ------- | -------- |
| node    | v23.11.0 |
| pnpm    | 9.15.9   |

### Common Local Development Issues

- `The table <table-name> does not exist in the current database.` - Run `pnpm prisma:push` push the state of the Prisma schema file to the database without using migrations files.
- The project is not building correctly locally - verify your versions of `node` and `pnpm` match the recommended versions above. Delete all `node_modules`, `.next`, and `.turbo` directories in the `apps` and `packages` directory. You may now reinstall `node_modules` by running `pnpm install` and attempt to rebuild the project with `pnpm build`.

### Dev Seed Script

This script seeds the database with development data for testing and development purposes.

**Basic seeding (adds data without deleting existing data):**

```bash
cd apps/web
pnpm run script dev/seed
```

**Truncate database before seeding (deletes all existing data first):**

```bash
cd apps/web
pnpm run script dev/seed --truncate
```

When using `--truncate`, the script will ask for confirmation before deleting any data.

## License

The repository contains code under [AGPLv3](LICENSE.md) and separate commercial terms for the [Enterprise Edition](<apps/web/app/(ee)/LICENSE.md>). Read both license files before using Enterprise Edition code. The original licensing terms and attribution are preserved in those files.
