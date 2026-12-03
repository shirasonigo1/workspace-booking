# Engineering Tasks — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-03
IDs are `T<milestone>.<n>`. "Deps" lists tasks that must be done first. M0–M2 are detailed. M3–M7 are at task level and will be expanded when their milestone starts.

---

## M0 — Foundation

| ID | Task | Deps | Acceptance criteria |
|---|---|---|---|
| T0.1 | **Workspace scaffold**: root `package.json` with npm workspaces (`apps/*`, `packages/*`), `tsconfig.base.json` (strict), ESLint (flat config) + Prettier, `.editorconfig`, `.nvmrc` (Node 24), `.gitignore`, root scripts `dev`, `build`, `lint`, `typecheck`, `test` | — | `npm install && npm run lint && npm run typecheck && npm run build` pass on a clean clone. **Check TypeScript 7 works with ESLint/Vite/Prisma tooling. If not, pin the previous major and record it in ADR-0001.** |
| T0.2 | **`packages/shared`**: Zod 4, build to ESM + types, folders `api/`, `ai/`, `domain/` (enums, Money, ISO time helpers), first schemas `Me`, `ErrorEnvelope` | T0.1 | Imported by both apps. Unit test for `Money` and the error envelope. |
| T0.3 | **API skeleton** (`apps/api`): Express 5, Zod-validated env config (fails fast), pino logger with requestId, `AppError` + error middleware producing the envelope, `/healthz`, `/readyz`, module folder template, `Clock` port | T0.2 | Supertest: health 200; unknown route 404 envelope; thrown `AppError` mapped to its status; missing env var exits with a clear message. |
| T0.4 | **Database**: compose Postgres (16+, pin image tag), Prisma 7 + `@prisma/adapter-pg` (CLI and client pinned to the same 7.x), migration 0001: extensions (`btree_gist`, `citext`), `organizations`, `users`, `user_roles`, `groups`, `group_members` with composite tenant FKs; separate app/migration DB roles; idempotent `seed.ts` (demo org, 4 users = 4 roles, 2 groups) | T0.3 | `npm run db:migrate && npm run db:seed` twice without errors. Test proves a `group_members` row can't reference a user from another org (FK error). |
| T0.5 | **Authentication**: middleware verifying Supabase JWT via `jose` `createRemoteJWKSet` (issuer, audience, alg allow-list, expiry); maps `sub` → user → `RequestContext`; `GET /me`. Test mode: local key pair + JWKS served by the test harness. | T0.4 | No token or bad signature → 401. Valid token for unknown subject → 403 `FORBIDDEN`. Deactivated user → 403. Valid → `/me` returns org, roles and groups. No secret or token in logs (checked by test on the log output). |
| T0.6 | **Authorisation and tenancy primitives**: `requireRole(...)`, `ctx` passed to services, repository helper requiring `orgId`, test helper `asUser(role, org)`, cross-tenant test template | T0.5 | Example admin route returns 403 for employee and 200 for org_admin. Template test shows a second org's data is invisible (404). |
| T0.7 | **Web skeleton** (`apps/web`): Vite + React 19 + TS, Tailwind 4, shadcn/ui init, React Router, TanStack Query, typed API client using shared schemas (parses responses), Supabase login (magic link), app shell with role-based nav, `/me` on load | T0.2, T0.5 | Logged-out user sees login. After login, the shell shows name and the nav for their roles. API errors show a toast with the message. Vitest + Testing Library test for the nav-by-role function. |
| T0.8 | **Containers**: multi-stage `apps/api/Dockerfile` (non-root user), `docker-compose.yml` (postgres, api, optional web), `.env.example` with every variable documented and no real values | T0.4 | `docker compose up` → `/readyz` 200 with migrations applied. Image runs as non-root. |
| T0.9 | ⏸ **Deferred by owner (2026-12-03: "don't worry about git")**. **CI**: GitHub Actions workflow: install (cache), lint, typecheck, unit + integration tests with a Postgres service, build web and api image | T0.1–T0.8 | Workflow file passes locally via `act` or on first push (push only with owner approval). |
| T0.10 | **Netlify config**: `netlify.toml` for `apps/web` (build command, publish dir, SPA fallback, `/api/*` proxy to `API_ORIGIN`) | T0.7 | `netlify build` (or equivalent local build) produces the site. Not deployed in M0. |
| T0.11 | **Project CLAUDE.md commands** updated to match the real scripts | T0.1–T0.10 | Every command listed in CLAUDE.md runs. |

**M0 prerequisites on the owner's side:**
- ✅ Docker runtime: OrbStack installed 2026-12-03.
- ⏳ Supabase project + `.env` (owner, see docs/ENVIRONMENT.md).
- ⏸ GitHub / CI: deferred by owner.

**M0 status (2026-12-03):** T0.1–T0.8, T0.10 and T0.11 are built and checked locally. T0.9 (CI) is deferred. Sign-in against a real Supabase project is not yet verified, because it needs the owner's `.env`.
Deviations: `.env.example` lives in `docs/ENVIRONMENT.md`, because Claude's permissions block `.env*` files. T0.7 uses an inline error panel instead of a toast, and its test is a plain Vitest unit test (no Testing Library yet).

---

## M1 — Identity & catalog admin

**Status (2026-12-03): built and verified locally, not deployed.** API 126 tests, shared 24, web 26; lint and typecheck clean; admin and Book flows checked by hand in Chrome against the dev stack. Open items carried forward:
- T1.2 "deleting a group with budgets → 409" waits for budgets (M4); today a delete removes memberships and grants.
- T1.8 Playwright happy path moves to M2 with the Playwright smoke suite (T2.x); the manual run is done.
- Boolean attribute filters treat an unset field as "no" (`attr.has_screen=false` matches rows without the key).

| ID | Task | Deps | Acceptance criteria |
|---|---|---|---|
| T1.1 | Admin users API: list, invite (creates `invited` user; email sending through the mock sender), update roles, primary group and status. **Migration: remove the `approver` role (D6)**. Web nav shows Approvals to org admins. | T0.6 | org_admin only. Cannot remove own org_admin role if last admin. Audit row written. No `approver` left in DB enum, shared `Role`, seed or nav. |
| T1.2 | Groups API: CRUD + replace members | T0.6 | Unique name per org. Deleting a group with budgets → 409. |
| T1.3 | Migration 0002: `locations`, `resource_types`, `resources`, `access_grants` with scope CHECK | T0.4 | Scope CHECK rejects zero or two targets (DB test). |
| T1.4 | Catalog admin API: locations, types (attribute schema validated by Zod), resources (attributes validated against type schema) | T1.3 | Invalid attributes → 400 with field path. `bookingMode` immutable once resources exist → 409. |
| T1.5 | Access grants API + `policy.canBook(ctx, resource)` pure function + unit tests (type, location and resource scopes; multiple groups) | T1.3 | Table-driven tests cover each scope and the "no grant" case. |
| T1.6 | Employee catalog API: `/locations`, `/resource-types`, `/resources`, `/resources/:id` filtered by grants | T1.5 | User without grants sees an empty list. Direct GET of an ungranted resource → 404. |
| T1.7 | Cross-tenant tests for every M1 table and endpoint | T1.1–T1.6 | Second org's ids → 404 on every route. |
| T1.8 | Admin UI: People (users, groups), Resources (locations, types with attribute builder, resources with generated form), Access tab | T0.7, T1.1–T1.5 | Admin can do US-A1–A3 end to end in the browser (manual run + Playwright happy path). |
| T1.9 | Employee UI: Book → browse by type, filters, ResourceCard, resource detail (no availability yet) | T0.7, T1.6 | Shows only granted resources. Attribute filters work. |
| T1.10 | Seed: realistic catalog (2 locations, 6 rooms, 3 cars, laptops ×10, 2 catering menus), grants | T1.3 | Seed runs twice cleanly. |

---

## M2 — Manual booking

| ID | Task | Deps | Acceptance criteria |
|---|---|---|---|
| T2.1 | Migration 0003: `booking_requests`, `booking_items` (+ CHECKs, **EXCLUDE constraint**), `external_busy_blocks` (table only), `idempotency_keys`, `notifications`, `audit_log`, `outbox_events` | T1.3 | DB test: two overlapping confirmed items on one exclusive resource → `23P01`. Overlap with a cancelled item is allowed. Back-to-back bookings (10–11, 11–12) are allowed. |
| T2.2 | Booking rules (hard) table + `policy.evaluateRules` pure function | T1.5 | Table-driven tests for lead time, min/max duration, opening hours across timezones (incl. DST change day), max active. |
| T2.3 | Pricing pure function (`free`, `per_booking`, `per_hour` rounding to minute, `per_unit`) | T1.3 | Unit tests incl. rounding. Money is integers only. |
| T2.4 | Availability service: exclusive/pooled/order + external busy blocks; `/resources/:id/availability`; `/availability/search` (+ alternatives: ±2 h same resource, same-type same-location) | T2.1 | Pooled: 10 laptops with 9 booked → quantity 1 free, quantity 2 not. Search returns only resources free for the whole interval. |
| T2.5 | Preview service + `POST /booking-requests/preview` | T2.2–T2.4 | Returns per-item availability, outcome, reasons, price. No writes (test asserts row counts unchanged). |
| T2.6 | Create service + `POST /booking-requests`: one transaction; **lazily expire overdue holds on the affected resources first (ADR-0015)**; pooled lock + check; exclusion mapping → 409; **admin override/bump (D2)**; idempotency; audit; outbox drained after commit | T2.5 | **Concurrency test:** 20 parallel requests for the same slot give exactly 1 success and 19 × 409. Pooled: parallel requests never exceed quantity. An overdue pending hold never blocks a new booking. Admin `override` cancels the overlapping item (reason `bumped`) and notifies its owner. Non-admin `override` → 403. Idempotent replay returns the same body. |
| T2.7 | List / get / modify / cancel (+ `replaces_item_id` flow stubbed until approvals exist) | T2.6 | Modify to an overlapping time → 409 and original unchanged. Cancel frees the slot immediately. |
| T2.8 | In-app notifications (created via outbox handler) + API | T2.6 | Confirmation notification appears after booking. Read and read-all work. |
| T2.9 | Booking UI: availability grid, draft (multi-item), live preview, confirm, result; My bookings tabs; modify; cancel | T2.4–T2.7 | US-E1, E2, E4 demonstrable. Conflict at submit shows the conflicting item + alternatives. |
| T2.10 | Playwright smoke: login → book room + laptop + catering → see in Upcoming → cancel | T2.9 | Runs in CI against compose stack. |
| T2.11 | First deploy (ADR-0014): Supabase Postgres (`wb_app` role, pooler URL with `pgbouncer=true`, migrations over the direct URL); API on **Vercel Hobby** (Express entry, region next to Supabase, daily cron with `CRON_SECRET`); web on **Netlify** with `/api/*` proxy to Vercel | T2.10 | Smoke test passes against the deployed URLs. Deploying needs the owner's approval and accounts. |

---

## M3 — Policy & approvals
- T3.1 Approval rules table + `policy.requiredApprovals` (always / cost_over / outside_policy; over_budget arrives in M4). No rule for rooms by default, so free rooms confirm instantly (D1). Deps T2.2.
- T3.2 Soft booking rules → `outside_policy` reason. Deps T2.2.
- T3.3 `approval_tasks` + create pending items with `hold_expires_at` (D1). Deps T3.1, T2.6.
- T3.4 Approvals API for **org admins** (D6): queue, approve, reject; self-approval blocked; all-tasks-approved → confirmed; approving an overdue item → 409 and expires it. Deps T3.3. *AC: parallel approve + reject → exactly one wins.*
- T3.5 Daily job endpoint (`CRON_SECRET`): tidy overdue holds, send expiry notifications, retry outbox (ADR-0015). *AC: with a fake clock, overdue items are expired by the next booking or by the job, whichever comes first. The endpoint refuses calls without the secret.*
- T3.6 Modify flow with replacement item (D9).
- T3.7 Policy simulator API + UI.
- T3.8 Approvals UI + pending status details ("waiting on …").
- T3.9 Audit log API + UI.

## M4 — Budgets
- T4.1 `budgets`, `budget_ledger` (no UPDATE/DELETE grant), `budget_balances` view.
- T4.2 Budget service: reserve / commit / release / refund / top-up / adjustment under `FOR UPDATE`.
- T4.3 Wire into create / approve / reject / expire / cancel. *AC: invariant test, ledger reconciles with confirmed items after a randomised sequence of 500 operations.*
- T4.4 `over_budget` approval trigger + approval → top-up + commit atomically (D12).
- T4.5 Budget admin API + UI (allocate per period, top-ups, ledger).
- T4.6 Employee budget page + BudgetMeter in preview.

## M5 — AI assistant
- T5.1 Shared Zod: `AssistantReply` blocks, tool arg schemas; JSON Schema generation verified against current OpenAI strict-mode requirements.
- T5.2 Proposals table + service (create/confirm/discard/expire), confirm → `booking.service.createRequest`.
- T5.3 Tool adapters (one per tool, each with unit tests, using ctx only).
- T5.4 Orchestrator loop (round cap, timeout, validation retry, fallback), using a model client port so tests use a scripted fake.
- T5.5 Hydration of blocks (drop unauthorised ids + log anomaly).
- T5.6 Conversations/messages persistence, DB-backed rate limiting, token logging. No retention job (D25).
- T5.7 Assistant UI: home input, drawer, block renderers reusing domain components, clarification chips, proposal card with confirm.
- T5.8 Eval set (≥ 60 cases) + runner + report; model selection ADR. *AC: ≥ 90% overall, 100% safety.*
- T5.9 Lint boundary: `assistant` cannot import Prisma or repositories (CI fails if it does).

## M6 — Calendar sync (mock Google, D16–D18)
- T6.1 Provider interface (upsert/delete event, list busy, add attendee) + **mock Google adapter** backed by `mock_calendar_events`, with failure injection (5xx, 401, timeout, duplicate delivery).
- T6.2 Mock "connection" record (no OAuth yet). The interface leaves room for OAuth + encrypted credentials when the real adapter arrives.
- T6.3 Resource ↔ calendar links UI/API.
- T6.4 Outbox delivery: drain after commit + daily retry (ADR-0015), backoff, dead-letter, idempotent upsert keyed by booking item id. Requester added as attendee (invite, D18).
- T6.5 Busy import from the mock (on demand when stale) → `external_busy_blocks`; availability includes them. Admin screen to add "external" mock events.
- T6.6 Sync conflicts detection + admin screen; reconciliation in the daily job; "Retry now" button.
- T6.7 Failure-injection tests against the mock.
- T6.8 (later) Real Google Calendar adapter + OAuth. Not in MVP.

## M7 — Reporting, email & hardening
- T7.1 Utilisation and expenditure views + API + CSV.
- T7.2 Reports UI.
- T7.3 `EmailSender` interface (mock/console sender from M1) + **Gmail / Google Workspace adapter** (D26); templates for confirmation/approval/rejection/expiry/bump.
- T7.4 Security review (authz matrix test, dependency audit, headers, rate limits), pentest pass of the running app.
- T7.5 Load test: booking create at 50 rps with contention; p95 target.
- T7.6 Backups and restore runbook; production deploy.
