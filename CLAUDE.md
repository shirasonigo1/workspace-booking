# Workspace Booking — Engineering Instructions

AI-powered workplace resource booking (rooms, cars, equipment, catering). npm-workspaces monorepo with a modular-monolith API.

**Spec status:** Product decisions D1–D28 were recorded on 2026-12-03 (`docs/PRODUCT.md` §7). Key ones that shape code: free rooms confirm instantly (D1); org admins can bump (D2); no buffers (D3); org admins approve and there is no `approver` role (D6); calendar and invites use a **mock Google adapter** (D16, D18); API and web on **Vercel Hobby** (two projects, web proxies `/api`), DB on **Supabase** (ADR-0014, ADR-0016); no frequent cron, so nothing may rely on a background job for correctness (ADR-0015). If code needs different behaviour, flag it and record a new dated decision.

## Read first
- `docs/ARCHITECTURE.md`: modules, boundaries, data flows
- `docs/DATABASE.md`: schema and invariants
- `docs/API.md`: endpoint contracts (the Zod schemas in `packages/shared` are authoritative)
- `docs/AI_DESIGN.md`: assistant rules
- `docs/TASKS.md`: what to build next, with acceptance criteria
- `docs/decisions/`: ADRs. A decision change means a new ADR, never an edit to an accepted one.

## Layout
```
apps/web          React + Vite + TS + Tailwind + shadcn/ui
apps/api          Express + TS; src/modules/<module>/{routes,service,repository}.ts; src/platform/*
packages/shared   Zod schemas: API contracts, AI blocks, domain enums
```

## Commands
Run from the repo root. Docker runs via OrbStack. Environment variables are documented in `docs/ENVIRONMENT.md`, and the `.env` file goes in the repo root.
```
npm install
npm run db:up                  # Postgres 18 in Docker (also creates wb_app role and wb_test DB)
npm run db:migrate             # prisma migrate dev (needs MIGRATION_DATABASE_URL)
npm run db:seed                # demo org; SEED_ADMIN_EMAIL becomes org_admin
npm run dev                    # api :3000 + web :5173 (Vite proxies /api)
npm run lint && npm run typecheck && npm test
npm run e2e -w @wb/web         # Playwright smoke test: own API :3100 + web :5174 on the wb_e2e DB (wiped each run), installed Chrome
docker compose --profile full up -d --build   # db + migrate + api container
```
- New migration: `cd apps/api && npx prisma migrate dev --create-only --name <name>`, append the hand-written SQL, then `npx prisma migrate dev`.
- API integration tests need `TEST_DATABASE_URL` / `TEST_MIGRATION_DATABASE_URL`. The test setup wipes that database and refuses any name not ending in `_test`.
- Module wiring: each module exposes `index.ts` (`create<Module>Module(db)`). Code outside a module imports only its `index.ts` or service. ESLint enforces repository privacy.
- Versions are pinned exactly. TypeScript is held at 6.0.x (ADR-0001), and Prisma CLI and client stay on the same 7.x.

## Non-negotiable rules
1. **Module boundaries.** Routes do parse → service → map, with no logic. A repository is imported only by its own module's service. Cross-module calls go through services.
2. **The assistant never touches data directly.** `modules/assistant` must not import Prisma or any repository. Its tools call services with the user's `ctx`. It has no tool that commits a booking, approval or cancellation (ADR-0010).
3. **Tenancy.** Every tenant table has `org_id` plus composite FKs. Every repository function takes `orgId`, and it comes from `ctx` only, never from request bodies or model output. Another org's row returns **404**. Add a cross-tenant test for each new table and endpoint.
4. **Invariants live in the database.**
   - Booking overlap uses the exclusion constraint.
   - Pooled capacity uses a locked sum.
   - Budgets go through the ledger only, with the budget row locked.
   - Never "check then insert" without a lock or constraint.
   - Lock resources in id order.
5. **Policy is pure and deterministic.** `policy/*` functions take data and return outcomes and reasons, with no I/O and no `Date.now()`. Use the injected `Clock`.
6. **Money** is integer minor units. **Time** is `timestamptz` UTC in storage, with IANA zones for display. No floats for money and no naive dates.
7. **One contract.** Request and response shapes are Zod schemas in `packages/shared`. The web app parses responses with them. Don't hand-write duplicate TS types.
8. **Errors** are `AppError(code, status, details)` and map to the envelope in API.md. Policy failures carry `PolicyReason[]`.
9. **Migrations.** Prisma generates the SQL, and constraints Prisma can't express are added by hand in the same migration. Each one gets a test proving it rejects the bad case. Never edit an applied migration.
10. **Secrets.** Config is env vars validated by Zod at startup. Don't commit or log secrets, tokens, or prompt and response bodies at info level. `.env*` files are gitignored, and `.env.example` documents the variable names only.

## Testing
- Use a real Postgres for anything involving transactions or constraints. Don't mock the DB there.
- Put a fake `Clock` wherever time matters. Include tests for DST and timezone edges.
- Concurrency tests for booking, pooled capacity and approvals.
- A change is done when its acceptance criteria in `docs/TASKS.md` are met on a running build and CI passes.

## Working style
- Do the smallest change the current task needs. No speculative abstractions, no new dependencies or infrastructure without a reason recorded in the PR or an ADR.
- Keep docs in step: change `API.md` / `DATABASE.md` in the same PR as the code.
- Report changed, tested, committed and deployed separately. Pushing, deploying and anything that costs money (live evals, cloud resources) need the owner's approval.
- Library versions: check npm and the official docs at the time of use. Don't rely on memory. Pin exact versions.
