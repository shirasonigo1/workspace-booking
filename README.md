# Workspace Booking

AI-assisted booking of workplace resources: meeting rooms, company cars, loaner equipment and catering. Employees book through visual flows or by asking an assistant; administrators decide who may book what, under which rules, with which approvals and within which budgets.

**Live demo:** https://workspace-booking-web.vercel.app (sign-in by email magic link; the demo organisation is a fictional company, Halcyon Robotics).

## What it does

**Employees**
- Browse only the resources their groups may book, filtered by type, location, capacity and attributes.
- Book several resources in one request (a room, laptops and lunch), see the price and budget impact before confirming, then modify or cancel.
- Free resources confirm instantly; a booking that breaks a soft rule or a cost threshold waits for approval and holds its slot for up to 48 hours.
- See their team's budget and get in-app notifications.

**Administrators**
- Users, groups and roles; locations, resource types (with custom attributes) and resources; access grants.
- Booking rules (opening hours, lead time, maximum duration, active bookings per user) and approval rules (cost thresholds).
- An approval queue showing cost, policy reasons and budget impact; monthly budgets per group with a ledger; a policy simulator; an audit log.

**Assistant**
- Turns "room for 6 tomorrow at 10 with coffee" into a proposal card the user confirms.
- It searches and checks through the same services as the UI and with the user's permissions. It never commits a booking itself and cannot bypass a rule ([ADR-0010](docs/decisions/0010-ai-proposes-user-confirms.md)).

## Architecture

```
apps/web          React 19 + Vite + TypeScript + Tailwind + shadcn/ui, TanStack Query
apps/api          Express 5 modular monolith: src/modules/<module>/{routes,service,repository}.ts
packages/shared   Zod schemas: the single API contract used by both apps
```

- **Hosting:** web and API on Vercel; Postgres and Auth on Supabase ([ADR-0014](docs/decisions/0014-hosting-vercel-supabase-netlify.md), [ADR-0016](docs/decisions/0016-web-on-vercel.md)).
- **Invariants live in the database.** Overlapping bookings are refused by an exclusion constraint, pooled capacity uses a locked sum, and budgets move only through an append-only ledger with the budget row locked. They hold under concurrent requests ([ADR-0007](docs/decisions/0007-conflict-prevention-exclusion-constraint.md), [ADR-0008](docs/decisions/0008-budget-ledger.md)).
- **Tenancy:** every tenant table carries `org_id` with composite foreign keys; another organisation's row returns 404 ([ADR-0005](docs/decisions/0005-tenant-isolation.md)).
- **Policy** is pure, deterministic code with an injected clock, so every rule is unit-testable.
- **No reliance on frequent cron:** expired holds are handled lazily on read, with a daily tidy job ([ADR-0015](docs/decisions/0015-background-work-without-frequent-cron.md)).

More: [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [API](docs/API.md) · [AI design](docs/AI_DESIGN.md) · [Product decisions](docs/PRODUCT.md) · [Roadmap](docs/ROADMAP.md) · [ADRs](docs/decisions/).

## Running it locally

Needs Node 24 and Docker. Put a `.env` in the repo root using the template in [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md).

```
npm install
npm run db:up            # Postgres in Docker
npm run db:migrate
npm run db:seed          # demo organisation; SEED_ADMIN_EMAIL becomes org admin
npm run db:seed:demo     # optional: the Halcyon Robotics demo company with sample bookings
npm run dev              # API on :3000, web on :5173
```

## Tests

```
npm run lint && npm run typecheck && npm test
npm run e2e -w @wb/web   # Playwright smoke test
```

API tests run against a real Postgres (transactions, constraints and concurrency are tested, not mocked), including cross-tenant checks for every table and endpoint and a randomised test that reconciles every budget to the cent.

## Status

Milestones M0–M5 are built and deployed: identity and catalog, booking, policy and approvals, budgets, and the assistant. Still to come: calendar sync through a mock Google adapter (M6), and utilisation and spend reports with email delivery (M7). The assistant's model has not been through its evaluation set yet. See [ROADMAP](docs/ROADMAP.md) and [TASKS](docs/TASKS.md).
