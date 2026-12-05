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
| T0.10 | ~~**Netlify config**~~ (superseded 2026-12-03 by ADR-0016: the web app goes on Vercel; replaced by `apps/web/vercel.json` in T2.11): `netlify.toml` for `apps/web` (build command, publish dir, SPA fallback, `/api/*` proxy to `API_ORIGIN`) | T0.7 | `netlify build` (or equivalent local build) produces the site. Not deployed in M0. |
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
- T1.2 "deleting a group with budgets → 409": done in M4 (a group with budgets or bookings charged to it → 409).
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
| T2.11 | First deploy (ADR-0014, ADR-0016): Supabase Postgres (`wb_app` role, pooler URL with `pgbouncer=true`, migrations over the direct URL); **two Vercel Hobby projects in one account**: API (Root Directory `apps/api`, Express entry, region next to Supabase, `CRON_SECRET` set and a `vercel.json` cron calling `/api/v1/internal/cron/daily` once a day, e.g. `0 3 * * *`) and web (Root Directory `apps/web`, `vercel.json` with `/api/*` rewrite to the API project, then SPA fallback); remove `apps/web/netlify.toml`; Supabase Auth redirect URL set to the web project's domain | T2.10 | Smoke test passes against the deployed URLs. Deploying needs the owner's approval and accounts. |

**Status 2026-12-03:** T2.1–T2.9 built and verified locally (API integration tests incl. the 20-way race and pooled race; manual run in Chrome: book room + catering in one request, policy reason shown, change time, notifications, cancel). T2.10 done locally on 2026-12-03: `npm run e2e -w @wb/web` signs in with the test-only sign-in (owner's choice; see ENVIRONMENT.md `E2E_AUTH_JWKS`), books Aurora + 2 laptops + coffee for 4 in one request, sees it in Upcoming and cancels it. It runs against its own `wb_e2e` database and its own ports, uses the installed Chrome, and was shown to fail when cancel is broken. Running it in CI waits for T0.9 (CI deferred). The submit-time conflict UI (409 with alternatives) is built but was only exercised through API tests, not by hand.

**T2.11 status (deployed 2026-12-04, closed 2026-12-05):** two Vercel Hobby projects in the `workspace-booking` team, `workspace-booking-api` (https://workspace-booking-api.vercel.app, region `dub1`) and `workspace-booking-web` (https://workspace-booking-web.vercel.app, `/api/*` rewritten to the API project, then SPA fallback); DB on Supabase. Checked 2026-12-05: `/healthz` and `/readyz` → 200 (DB reachable), the web proxy reaches the API (`/api/v1/me` without a token → 401), and the daily cron endpoint refuses a call without the secret (401), so `CRON_SECRET` is set; the cron runs `0 3 * * *`. The owner ran the smoke test against the deployed URLs and it passed (reported 2026-12-05). `apps/web/netlify.toml` is gone.
Deviations from the plan: the API's install step is `npm ci --include=dev`, so the build still gets its dev dependencies (Prisma CLI, TypeScript) with `NODE_ENV` set on the Vercel project; a root `.vercelignore` allowlist keeps uploads to the files the builds need (no `.env`, installs or build output). Both projects deploy from the repo root with `vercel deploy`.

---

## M3 — Policy & approvals

Design: ADR-0017. Deploy (T2.11) waits until after M4 (D29).

| ID | Task | Deps | Acceptance criteria |
|---|---|---|---|
| T3.1 | Migration: `approval_rules` (scope, trigger `always`/`cost_over`, threshold), `approval_tasks` (one per item, `reasons` jsonb, decision fields), `booking_items.slot_key` + exclusion constraint with `slot_key WITH <>` | T2.1 | DB tests: a replacement may overlap its own original but not another booking; checks reject bad rows (cost_over without threshold, decided task without decider, rejected without comment); cross-org FKs. |
| T3.2 | Pure policy: soft booking rules → approval reasons; `requiredApprovals` (always / cost_over); outcome denied / needs_approval / allowed | T2.2 | Table tests: soft vs hard on the same field, every matching approval rule applies, cost exactly at the threshold doesn't trigger. |
| T3.3 | Create with approvals: pending items with hold `min(+48 h, start)`, one task, admins and requester notified; preview shows `needs_approval` and can submit; lazy expiry also expires tasks and notifies | T3.1, T3.2 | Free room without rules → confirmed (D1). Room with an `always` rule → pending, holds the slot. Overdue hold never blocks and is reported expired. |
| T3.4 | Approvals API for org admins (D6): queue, approve, reject (comment required) | T3.3 | Parallel approve + reject → exactly one wins. Self-approval → 403. Approving an overdue item → 409 and it expires. Requester notified of each outcome. Non-admin → 403. Cross-tenant → 404. |
| T3.5 | Daily job `GET /internal/cron/daily` with `CRON_SECRET` (ADR-0015): expire overdue holds across orgs, notify, drain outbox | T3.3 | No or wrong secret → 401; secret unset → endpoint refuses. With a fake clock, an overdue item is expired by whichever comes first, the next booking or the job. |
| T3.6 | Modify with a replacement item when the change needs approval (D9) | T3.4 | Original stays confirmed until approval; approval cancels the original; rejection leaves it; only one pending change; cancelling the original cancels the change. |
| T3.7 | Rules admin API + UI: booking rules (hard/soft) and approval rules; policy simulator `POST /admin/policy/simulate` + UI | T3.2 | Simulator shows the preview as the chosen user would see it, including "no access" for resources they can't book. |
| T3.8 | Approvals UI (queue, approve, reject with comment) + pending details for requesters ("waiting on an org admin", hold end) | T3.4 | Manual run in Chrome; smoke test extended with an approval. |
| T3.9 | Audit log API (`GET /admin/audit-log`, filters, cursor) + UI | — | Org admins only; cross-tenant test. |

**Status 2026-12-04:** T3.1–T3.9 built and verified locally. API integration tests cover every criterion above (322 API tests in total, incl. parallel approve/reject, same-key replay of a decision, overdue approval → 409 + expiry, changes waiting beside their original, the daily job across organisations and its secret, the simulator and the audit log); three guards were broken on purpose and the tests caught each. The Playwright smoke test now has a second case: the demo employee orders 5 lunch platters (> the seeded €100 rule), the admin approves in the Approvals screen, the employee sees it confirmed. Manual run in Chrome on the dev build: rules page, policy check ("no access" for a car), a 5-hour room booking sent for approval with its reason and hold time, the admin's own request shown without decision buttons, audit log, cancel → approval "Withdrawn". Seed adds a soft rule (rooms over 4 h) and an approval rule (catering over €100).
Known gaps, not blocking: opening hours and an approval rule's threshold can only be edited through the API; an admin override that bumps a booking does not also withdraw that booking's pending change; for pooled resources a pending change and its original both count against other people's capacity until decided (conservative). The daily cron entry was added with the deploy (T2.11, 2026-12-04).

## M4 — Budgets
- T4.1 `budgets`, `budget_ledger` (no UPDATE/DELETE grant), `budget_balances` view.
- T4.2 Budget service: reserve / commit / release / refund / top-up / adjustment under `FOR UPDATE`.
- T4.3 Wire into create / approve / reject / expire / cancel. *AC: invariant test, ledger reconciles with confirmed items after a randomised sequence of 500 operations.*
- T4.4 `over_budget` approval trigger + approval → top-up + commit atomically (D12).
- T4.5 Budget admin API + UI (allocate per period, top-ups, ledger).
- T4.6 Employee budget page + BudgetMeter in preview.

Design: ADR-0018 (who pays; no budget = €0, owner's choice 2026-12-04; top-up on approval; lock order). First deploy (T2.11) done after M4, see the M2 section.

**Status 2026-12-04:** T4.1–T4.6 built and verified locally. Migration `20261206090000_budgets` (budgets, append-only ledger, `budget_balances` view, CHECKs, one allocation per budget), each rule tested against the database. API tests cover charging on create, over budget (preview, pending, approval tops up exactly the shortfall), counting items in order, €0 when there is no budget, no paying group → 422, reject/cancel/expiry releases, cancel refunds, changes in place and side by side, bumps, two parallel bookings against one budget, the admin API (allocate once, idempotent top-ups, signed adjustments, ledger), who may see what, cross-tenant 404s, and group deletion → 409. The randomised test (500 operations, seeds 20261204, 1, 7, 99) reconciles every budget to the cent; breaking the cancel refund or the approval top-up on purpose makes it fail. Playwright smoke now also checks the budget impact on the draft, the budget line on the approval card and the employee Budgets page. Manual run in Chrome on the dev build: employee Budgets page, admin Budgets tab (ledger, a period without budgets offering Allocate). Seed allocates €2,000 per group for this period and the next two.
Known gaps, not blocking: legacy priced bookings made before M4 have no budget and are never charged or refunded; an admin can only change a draft's paying group to one of their own groups; the approval queue shows each item's budget but not how several waiting items add up.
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

**Status 2026-12-05 (branch `m5-ai-assistant`, not merged):** T5.1 and T5.9 done. T5.2 built and tested locally: migration `20261207090000_assistant_proposals` (conversations + proposals, CHECKs, FK pinning a proposal to its conversation's owner), a `conversations` module that owns the assistant's tables (ADR-0019, proposed) with create/get/confirm/discard and lazy expiry, `POST /assistant/proposals/:id/confirm` and `/discard`, shared `AssistantProposal` and `ConfirmProposalRequest`, and `booking.getItem`. 18 API tests: every CHECK and the FK; preparing books and charges nothing; confirm books with `source: 'assistant'`; replays and five parallel confirms make one booking; edits, no override; slot taken → 409 and still open; expiry after 30 min; discard; change pinned to the item version; cancel; Idempotency-Key required; other user / other organisation → 404. Breaking the once-only key or the owner check makes a test fail. Total API tests 393.
Not done in T5.2: change proposals carry no preview yet; there is no conversation API (T5.6). Not run in a browser: there is no UI for proposals until T5.7.

**Status 2026-12-05 (same branch): T5.3 and T5.4 built and tested locally with a scripted fake model; no call to OpenAI was made.**
- T5.3: ten tools in `modules/assistant/tools.ts`, each a thin adapter over a service with the user's context marked `actor: 'assistant'`. Strict argument schemas (no orgId/userId), compact results, descriptions only inside `data` and cut to 300 characters, slot holders never shown, money formatted by the server. Errors go back to the model as `{ error: { code, message } }`, never thrown. Every call is audited (`assistant.tool_called`, actor `assistant`, on behalf of the user). New: `policy.explainForResource` (pure `explainRules`) and `audit.record`.
- T5.4: `orchestrator.ts` loop over a `ModelClient` port; OpenAI adapter in `model.ts` (`openai` 7.71.0, Responses API, `store: false`, strict tools + strict `assistant_reply` format, every output item sent back in order). Limits: 6 rounds, 30 s, one validation retry, then a text fallback that points to manual booking. Logs counts only (tokens, rounds, outcome, model, prompt version), never the user's words or replies. Config `OPENAI_API_KEY` + `OPENAI_MODEL` (+ optional `OPENAI_REASONING_EFFORT`); half set → assistant off with a warning.
- Tests: 12 tool tests, 9 orchestrator tests, 1 config test (API total 415). Breaking the replay of output items, the hiding of slot holders, or the validation retry each made a test fail.
- Not verified: the real OpenAI adapter has not been called. OpenAI's docs allow `tools` and `text.format` in one request but don't describe the combination explicitly (checked 2026-12-05), so the first live turn must confirm it.
- **T5.5 and T5.6 (same day, same branch):** hydration (`assistant/hydrate.ts`) turns every id block into data from the services with the user's context, drops ids the user can't see (logged as an anomaly, counts only), drops empty blocks, and falls back to a short apology if nothing is left. Migration `20261208090000_assistant_messages`; `POST/GET /assistant/conversations`, `GET /assistant/conversations/:id` (hydrated at read time), `POST /assistant/conversations/:id/messages` (rate limit 20 per user per 10 min under an advisory lock; history of the last 12 turns; client time zone and page; `503 UNAVAILABLE` when the assistant is off). Tokens, model, prompt version and outcome stored on each reply. Tests: 13 hydration (incl. DST and half-hour zones), 12 messages (incl. ten parallel messages at the limit → exactly one accepted, which fails 5 of 5 runs without the lock). API total 440.
- **Live check 2026-12-05 (run by the owner):** a three-step check against OpenAI passed (key and model valid, a plain request, and the app's exact request with the 10 strict tools plus the strict reply format), and the assistant answered in the local app. This settles the tools + `text.format` question above.
- **T5.7 (same day, same branch):** Home is now the assistant; an "Assistant" button opens a drawer on every other page, which sends the page being viewed (`/book/:id` → resource, `/bookings/:id` → booking request) and the browser's time zone. Replies render with the manual screens' components (`ResourceCard`, `AvailabilityGrid` for one day, `BudgetMeter`, `StatusBadge`, policy reasons); clarification chips (latest reply only) and grid slots send a message. The proposal card shows items with fresh resource names, the preview badge, total and budget impact, and offers Confirm (one idempotency key per card), "Edit in booking form" (copies the items into the manual draft) and Discard; once booked it links to the booking. Text is a small Markdown subset rendered as React elements, links only to pages of this app. Rate limit and "assistant off" errors say what to do; a refused message keeps its text.
- Tests: 11 unit tests (text and links, page context); one Playwright test with the model's replies scripted at the network edge (no OpenAI call) and the real preview and booking: ask → quick reply → confirm → the booking exists → drawer on a resource page with history, page context, a blocked external link, and the 429 message. Allowing any link or dropping the page context each made it fail.
- Still not done in M5: the per-organisation monthly token alert; evals (T5.8). Not covered by a browser test: "Edit in booking form", Discard, and the availability, policy, budget and booking-list renderers (typechecked only). Home has no upcoming/pending lists yet and there is no list of past conversations (only "New conversation"). Change and cancel proposals don't show which booking they change. Hydrating a long conversation calls the services once per id, which may be slow for very long chats.

**Deployed 2026-12-05 (owner's request; T5.8 skipped for now):** `main` fast-forwarded to M5 (`3d267a2`) and pushed. The owner applied the two assistant migrations to Supabase with `prisma migrate deploy` and set `OPENAI_API_KEY` and `OPENAI_MODEL` on the API project. Both Vercel projects deployed with the CLI (`vercel deploy --prod --project …`; the projects are not connected to Git, so a push alone does not deploy). Checked after deploy: API `/healthz` and `/readyz` → 200, `/api/v1/assistant/conversations` without a token → 401 on the API and through the web proxy, and the served web bundle contains the assistant screen. Not checked: a signed-in assistant conversation on the live site. T5.8 (evals and the model choice) is still open, so the production model has not been evaluated.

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
