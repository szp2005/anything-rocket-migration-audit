# Anything (Create.xyz) & Rocket.new (DhiWise) Local Migration Audit CLI

Zero-dependency, **100% offline** Node.js 20+ CLI that scans your exported **Anything (formerly Create.xyz)** or **Rocket.new (formerly DhiWise)** project before you migrate to your own **GitHub, Vercel, and Supabase** accounts.

- **Zero network calls** — your code and `.env` files never leave your machine.
- **Automatic secret redaction** — real secret values are masked to `***REDACTED(len=N)***` in both terminal and Markdown output.
- **~350 lines of plain ESM** — inspect [`rescue-audit.mjs`](./rescue-audit.mjs) in full before running.

## Verified Shutdown Deadlines

| Platform | Cutoff | Impact | Official Reference |
| --- | --- | --- | --- |
| **Rocket.new (DhiWise)** | **Dec 31, 2026 (23:59:59 UTC)** | Complete shutdown: accounts, ZIP downloads, GitHub sync, hosted sites, custom domains go offline (AI builder ended Dec 5). | [GitHub Sync to Vercel Docs](https://docs.rocket.new/help/migrate-to-vercel/github-sync) |
| **Anything (Create.xyz)** | **Jan 4, 2027 (23:59:59 UTC)** | Hosting ends: published apps and `.created.app` subdomains go offline (editor ended Dec 11; unexported data deleted **Mar 4, 2027**). | [anything.com/migrate](https://www.anything.com/migrate) · [Closure Docs](https://www.anything.com/docs/closure) |

## What It Catches

1. **Rocket.new `.env` / `env.json` placeholder traps** (`YOUR_*`, `REPLACE_*`, `PLACEHOLDER`, `<...>`, empty values) — exported env files often omit real production keys; copy live secrets manually before Dec 31.
2. **Browser-exposed client secrets (`NEXT_PUBLIC_*`, `VITE_*`, `PUBLIC_*`, `REACT_APP_*`)** — catches accidental browser exposure of `SERVICE_ROLE`, `STRIPE_SECRET`, webhook secrets, DB URLs, or `sk_live_` / `whsec_` tokens when moving env vars to Vercel.
3. **Unmerged `rocket-update` Git branches** — Rocket two-way GitHub sync commonly opens a PR from `rocket-update` into `main`; deploying `main` before merging ships stale code.
4. **Anything PostgreSQL `auth_*` SQL dumps** — detects `CREATE TABLE ... auth_*`, `sessions`, and `password_hash` statements that require careful Supabase schema alignment before `pg_restore`.
5. **Hardcoded vendor URLs & webhooks** — lists relative file paths and line numbers for `.created.app`, `anything.com`, `rocket.new`, `dhiwise`, plus Stripe / RevenueCat / OAuth callback references.
6. **Build & framework checks** — detects Next.js, Vite/React, Flutter (`pubspec.yaml`), Node backends, Prisma/Drizzle, and missing `build`/`start` scripts or Node engine pins.

## Quick Start

Requires **Node.js 20+** (no `npm install` needed):

```bash
git clone https://github.com/szp2005/anything-rocket-migration-audit.git
cd anything-rocket-migration-audit

unzip /path/to/your-export.zip -d ./exported-app
node rescue-audit.mjs ./exported-app --out MIGRATION-AUDIT.md
```

Optional JSON output for automation:

```bash
node rescue-audit.mjs ./exported-app --json
```

Run the built-in unit test suite:

```bash
node --test test/rescue-audit.test.mjs
```

## Critical Pre-Cutover Reminders

- **Anything Stripe ordering**: Keep Stripe connected on Anything until your new Vercel + Supabase deployment passes a live test transaction, then release Stripe from Anything.
- **Rocket free-tier export lock**: ZIP download and GitHub sync require a Pro+ plan; email `support@rocket.new` immediately if locked on free tier.
- **Rotate keys after cutover**: Rotate exported production API and webhook secrets once live on your own infrastructure (old platform build logs may retain prior values).

## Interactive Checklists & Done-For-You Rescue

- Free browser-local [Anything (Create.xyz) Migration Checklist](https://rescue-migrate.vercel.app/anything-checklist?utm_source=github&utm_medium=readme&utm_campaign=rescue_migrate_launch)
- Free browser-local [Rocket.new (DhiWise) Migration Checklist](https://rescue-migrate.vercel.app/rocket-checklist?utm_source=github&utm_medium=readme&utm_campaign=rescue_migrate_launch)
- Need a fixed-price 24-48h migration straight into YOUR own GitHub, Vercel, and Supabase accounts? Scope & pricing at [RescueMigrate](https://rescue-migrate.vercel.app/?utm_source=github&utm_medium=readme&utm_campaign=rescue_migrate_launch).

## License

MIT — see [LICENSE](./LICENSE). Not affiliated with Anything (Create.xyz) or Rocket.new (DhiWise).
