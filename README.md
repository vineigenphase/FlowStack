# FlowStack

**The right apps for a Xero business, worked out from its own books.**

[**Visit the site: flowstack-xi-ten.vercel.app**](https://flowstack-xi-ten.vercel.app)

![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Postgres](https://img.shields.io/badge/Postgres-row--level%20security-4169E1?logo=postgresql&logoColor=white)
![Vercel](https://img.shields.io/badge/Hosted%20on-Vercel-000?logo=vercel&logoColor=white)

![FlowStack summary page for a sample business: lines worth a look, each matched to an app](docs/app-ui/screenshots/summary-1440.png)

## What it is

Finance teams choose software from generic directories and sponsored lists.
FlowStack starts from the ledger instead. A finance lead or accountant connects
Xero, **read-only**, and FlowStack:

- **finds the apps already in use** from supplier bills
- **reads the statements line by line** and shows which lines are worth a look
- **matches apps to each gap**, with the reasons and the evidence behind them
- **checks back after install** to see whether the app is working

Nobody can pay to rank higher.

## Screenshots

**Stack map.** Xero in the middle, each finance job around it, gaps highlighted, and
the fixes in the order to do them.

![Stack map for a sample business with gaps in inventory, payables, payroll and data capture](docs/app-ui/screenshots/map-1440.png)

**Why this app.** Every match explains itself, and an unknown price says "not
published" instead of guessing.

![App detail panel explaining a match](docs/app-ui/screenshots/panel-1440.png)

*All screenshots use a made-up sample business.*

## Principles

- **Read-only.** FlowStack never writes to a customer's ledger.
- **No AI training on customer data.** AI is optional and used for inference only.
- **Tenant isolation.** Customer tables are protected by Postgres row-level security.
- **No guessing.** Missing facts are shown as missing.
- **Sample data is always labelled.**

## Tech

**Next.js 16** (App Router) · **React 19** · **TypeScript** · **Postgres** (Neon) with
**Drizzle ORM** · **Stripe** · **Sentry** · **Vitest** and **Playwright** · **Vercel**

## Run it locally

You need Node 20+ and pnpm. With `DATABASE_URL` empty, the app uses an embedded
Postgres, so there is no Docker and no Xero account to set up.

```bash
pnpm install
cp .env.example .env.local     # fill in TOKEN_ENC_KEY and SESSION_SECRET; set DEMO_ENABLED=true
pnpm db:migrate
pnpm db:seed
pnpm dev                       # then open http://localhost:3000/demo
```

| Command | What it does |
|---|---|
| `pnpm lint` | ESLint and type check |
| `pnpm test` | Unit tests |
| `pnpm test:e2e` | Browser tests |
| `pnpm eval` | False-positive check on the labelled set |

## Project layout

```
app/        pages and API routes
components/ UI
lib/        Xero client, sync, detection, signals, matching, billing
catalog/    the app catalogue and rules (YAML)
db/         schema and migrations
fixtures/   labelled sample businesses
tests/      unit tests        e2e/  browser tests
```

## Licence

Copyright © 2026 the FlowStack founders. All rights reserved. See [NOTICE](NOTICE)
for third-party notices. FlowStack is not affiliated with or endorsed by Xero.
