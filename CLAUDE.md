# Workspace Booking — Engineering Instructions

AI-powered workplace resource booking (rooms, cars, equipment, catering). npm-workspaces monorepo with a modular-monolith API.

**Spec status:** Specification drafted 2026-12-03 and awaiting owner approval. Product decisions D1–D26 are deferred, and their working defaults are in `docs/PRODUCT.md` §7. **Don't silently change a default.** If code needs a different behaviour, flag it and update the doc.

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
(Finalised in task T0.11. Until then, these are the intended names.)
```
npm install
docker compose up -d db        # Postgres
npm run db:migrate             # prisma migrate dev
npm run db:seed
npm run dev                    # api + web
npm run lint && npm run typecheck && npm test
npm run test:e2e               # Playwright (from M2)
npm run eval:assistant         # live model evals (M5; costs money, run on request)
```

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
