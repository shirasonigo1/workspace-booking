# Architecture — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-03
Related: [DATABASE](DATABASE.md) · [API](API.md) · [AI_DESIGN](AI_DESIGN.md) · [decisions/](decisions/)

## 1. Principles

1. **Modular monolith.** One deployable API, split into modules with explicit boundaries. No microservices. (ADR-0002)
2. **The database enforces invariants.** No double booking and no cross-tenant references. Code checks are a second layer, not the only one. (ADR-0005, ADR-0007)
3. **Deterministic core, probabilistic edge.** Policy, pricing, availability and budgets are pure, tested code. The LLM only chooses which service to call and how to phrase the result. (ADR-0010)
4. **One contract.** Zod schemas in `packages/shared` define API requests/responses and AI UI blocks for both frontend and backend. (ADR-0011)
5. **No infrastructure we don't need.** Postgres is the database, the job queue (outbox) and the reporting store. No Redis, message broker or search engine in MVP.

## 2. System context

```mermaid
flowchart LR
  emp([Employee]) --> web
  adm([Administrator]) --> web
  web["Web app<br/>React + Vite<br/>(Vercel static, /api proxied)"] -- "HTTPS JSON<br/>Bearer JWT" --> api
  web -- login --> auth["Supabase Auth"]
  api["API<br/>Express modular monolith<br/>(Vercel Function)"] --> db[("Supabase Postgres<br/>(pooler, transaction mode)")]
  api -- "verify JWT (JWKS)" --> auth
  api -- "Responses API" --> openai["OpenAI"]
  api -- "push events / read busy" --> cal["Google Calendar<br/>(MVP: mock adapter, D16)"]
  cal -- "change notifications" --> api
  api --> mail["Email provider"]
```

## 3. Repository layout (ADR-0001)

```
workspace-booking/
├── apps/
│   ├── web/                 React + TS + Vite + Tailwind + shadcn/ui
│   │   └── src/
│   │       ├── app/         router, providers, layout shell
│   │       ├── features/    booking, assistant, approvals, budgets, admin/*
│   │       ├── components/  ui/ (shadcn) + shared domain components (ResourceCard, …)
│   │       └── lib/         api client, auth, formatting
│   └── api/                 Express + TS
│       ├── prisma/          schema.prisma, migrations/ (incl. raw SQL), seed.ts
│       └── src/
│           ├── modules/<module>/   routes.ts · service.ts · repository.ts · *.test.ts
│           ├── platform/    config, db, auth, context, errors, logger, outbox, clock
│           └── main.ts
├── packages/
│   └── shared/              Zod schemas: api/*, ai-blocks, enums, money, time
├── docs/
├── docker-compose.yml
└── package.json             npm workspaces
```

## 4. Modules and responsibilities

| Module | Responsibility | Owns tables | May call |
|---|---|---|---|
| `identity` | Orgs, users, roles, groups, membership, current-user context | organizations, users, user_roles, groups, group_members | — |
| `catalog` | Locations, resource types (mode + attribute schema), resources | locations, resource_types, resources | identity |
| `policy` | Pure evaluation: access, booking rules, approval requirement, pricing. Reads config through catalog/identity. | access_grants, booking_rules, approval_rules | identity, catalog |
| `booking` | Availability, preview, create/modify/cancel, state machine, hold expiry | booking_requests, booking_items, external_busy_blocks (read) | policy, budget, catalog, approvals, outbox |
| `approvals` | Approval tasks, decisions, queues | approval_tasks | identity (booking calls in; approvals emits events back) |
| `budget` | Budgets, ledger, balances, top-ups | budgets, budget_ledger | identity |
| `calendar-sync` | Provider adapters, connections, outbox worker, busy import, webhooks | calendar_connections, resource_calendar_links, external_busy_blocks | catalog, booking (read) |
| `notifications` | In-app notifications, email dispatch | notifications | identity |
| `reporting` | Utilisation and expenditure queries, CSV | (SQL views) | — (read-only) |
| `assistant` | OpenAI orchestration, tools, hydration | — (ADR-0019) | **services only**: identity (profile), catalog, booking, policy, budget, approvals, conversations, audit |
| `conversations` | Storage for the assistant: conversations, messages, proposals; confirm/discard (ADR-0019) | assistant_conversations, assistant_messages, assistant_proposals | booking |
| `audit` | Append-only action log | audit_log | — |

**Boundary rules** (enforced by lint rule `import/no-restricted-paths` and review):
- A module's `repository.ts` is only imported by its own `service.ts`.
- Cross-module calls go through the other module's `service.ts` (exported functions).
- `assistant` never imports Prisma or any repository.
- Routes contain no business logic: parse with Zod → call service → map result.

### Layering inside a module

```mermaid
flowchart TB
  R["routes.ts<br/>HTTP, Zod parse, authz guard"] --> S["service.ts<br/>business rules, transactions"]
  S --> P["policy (pure functions)"]
  S --> Repo["repository.ts<br/>Prisma queries, always scoped by orgId"]
  Repo --> DB[(Postgres)]
  A["assistant tools"] --> S
```

### Request context

Every request gets a `RequestContext { orgId, userId, roles, groupIds, requestId, actor: 'user' | 'assistant' | 'system' }` from the auth middleware. Services take `ctx` as their first argument. Repositories take `orgId` explicitly. The model never supplies `orgId` or `userId`.

## 5. Key data flows

### 5.1 Manual booking (submit)

```mermaid
sequenceDiagram
  actor U as Employee
  participant W as Web
  participant B as booking.service
  participant P as policy
  participant G as budget.service
  participant DB as Postgres
  U->>W: Fill booking form, click Confirm
  W->>B: POST /booking-requests (Idempotency-Key)
  B->>P: evaluate(items, ctx)  (pure)
  P-->>B: per item: allowed | needs_approval(reasons) | denied(reasons) + price
  alt any item denied
    B-->>W: 422 POLICY_DENIED (reasons)
  else
    B->>DB: BEGIN
    B->>DB: lock budget row and pooled resources (FOR UPDATE)
    B->>DB: insert request + items (status confirmed | pending_approval)
    Note over DB: EXCLUDE constraint rejects overlap → 409 CONFLICT, rollback
    B->>G: reserve(amount) / commit(amount) ledger rows
    B->>DB: insert approval_tasks, outbox events, audit rows
    B->>DB: COMMIT
    B-->>W: 201 request with item statuses
  end
```

### 5.2 Approval

```mermaid
sequenceDiagram
  actor A as Approver
  participant AP as approvals.service
  participant B as booking.service
  participant G as budget.service
  A->>AP: POST /approvals/:id/approve
  AP->>B: onApproved(itemId) (same transaction)
  B->>B: status pending_approval → confirmed (optimistic version check)
  B->>G: convert reservation → commit (+ top-up if over_budget approval)
  B->>B: outbox: calendar.push, notify.requester
```

Rejection and expiry follow the same path. The item moves to `rejected` or `expired`, the reservation is released, and the slot frees up because the exclusion constraint only covers holding statuses.

### 5.3 Assistant turn (details in AI_DESIGN)

```mermaid
sequenceDiagram
  actor U as Employee
  participant W as Web
  participant AS as assistant.service
  participant O as OpenAI Responses API
  participant S as Business services
  U->>W: "Room for 6 tomorrow 10–11 with coffee"
  W->>AS: POST /assistant/conversations/:id/messages
  loop until final answer (max 6 tool rounds)
    AS->>O: responses.create(instructions, history, tools, text.format=AssistantReply)
    O-->>AS: function_call(search_resources, …)
    AS->>S: catalog/booking/policy service with user's ctx
    S-->>AS: result (only what the user may see)
  end
  O-->>AS: AssistantReply {blocks:[resource_cards, booking_proposal]}
  AS-->>W: validated blocks
  U->>W: clicks Confirm on proposal card
  W->>AS: POST /assistant/proposals/:id/confirm
  AS->>S: booking.service.createRequest(ctx, proposal.items) — same path as 5.1
```

### 5.4 Calendar synchronisation (ADR-0009)

```mermaid
flowchart LR
  tx["Booking transaction"] -- "same COMMIT" --> ob[("outbox_events")]
  ob --> wk["Outbox drain<br/>(after commit via waitUntil,<br/>+ daily job; SKIP LOCKED)"]
  wk -- "upsert/delete event<br/>idempotent by booking item id" --> prov["Provider adapter<br/>(mock Google in MVP)"]
  wk -- "failure → backoff, attempts++" --> ob
  prov -- "on-demand when stale<br/>(webhook with real Google)" --> imp["Busy importer"]
  imp --> bb[("external_busy_blocks")]
  bb --> avail["Availability + conflict check"]
```

- Outbound: at-least-once delivery. External events carry our item id (private extended property), so a retry upserts instead of duplicating.
- Inbound: busy blocks from linked calendars (events not created by us) are imported. Availability treats them as busy. Because they live in another table, the exclusion constraint can't cover them, so the booking service re-checks them inside the transaction. A block imported after a booking was confirmed creates a **sync conflict** that the admin sees in Integrations. We never auto-cancel.
- Reconciliation: part of the daily job (ADR-0015).
- **Mock Google adapter (D16, D18):** implements the same provider interface. It stores events in `mock_calendar_events`, adds the requester as an attendee (the "invite"), lets admins create external events to simulate outside meetings, and can inject failures to exercise retries. The real Google adapter replaces it without touching booking code.

## 6. Cross-cutting concerns

| Concern | Approach |
|---|---|
| Authentication | Supabase Auth issues JWT; API verifies signature locally via JWKS (`jose`), checks issuer/audience/expiry, maps `sub` → `users.auth_subject`. (ADR-0004) |
| Authorisation | Role checks in routes (`requireRole`); resource-level checks in `policy` (grants). Same functions used by assistant tools. |
| Tenant isolation | `org_id` on every tenant row; composite FKs `(org_id, x_id)`; repositories require `orgId`; cross-tenant tests per module. RLS deferred. (ADR-0005) |
| Transactions | Prisma interactive transactions; READ COMMITTED + explicit row locks + DB constraints; exclusion violation `23P01` → 409. |
| Idempotency | `Idempotency-Key` header on POSTs that create bookings/decisions; stored per (org, user, key) for 24 h. |
| Rate limiting | Counters in Postgres (serverless instances share no memory). |
| Time | All timestamps `timestamptz` UTC; resources/locations carry IANA timezone; a `Clock` port is injected so tests control "now". |
| Money | Integer minor units + org currency; no floats. |
| Errors | Typed `AppError(code, httpStatus, details)`; one error envelope (see API.md). |
| Logging | Structured JSON (pino) with requestId, orgId, userId; no tokens, no prompt bodies at info level. |
| Background work | No always-on worker (Vercel Hobby, ADR-0014/0015). Holds expire lazily inside booking transactions. Outbox is drained after commit with `waitUntil`. A daily cron (`CRON_SECRET`-protected) retries and tidies. Everything is safe to run concurrently via `FOR UPDATE SKIP LOCKED`. |
| Configuration | Env vars validated by Zod at startup; fail fast. |
| Observability | `/healthz`, `/readyz`; request metrics logged; OpenAI token usage logged per turn. |

## 7. Deployment (ADR-0014, ADR-0016)

```mermaid
flowchart LR
  gh["GitHub<br/>main branch + PRs"] -- "CI: lint, typecheck, test, build" --> gh
  gh -- "build web" --> net["Vercel project: web<br/>static SPA + /api rewrite"]
  gh -- "deploy api" --> ver["Vercel project: api (Hobby)<br/>Express as one function<br/>+ daily cron"]
  net -- "/api/* proxy" --> ver
  ver -- "pooler :6543, wb_app" --> pg[("Supabase Postgres")]
  dev["Developer / CI"] -- "prisma migrate deploy<br/>(direct connection, owner)" --> pg
```

- **Local:** Docker (OrbStack) runs Postgres. `npm run dev` runs the API (Express server) and Vite. `docker compose --profile full up` runs the API image too, as a portable fallback.
- **Environments:** local → staging → production. Migrations run as a release step (`prisma migrate deploy`) before the new API version receives traffic.
- **Vercel, two projects in one account (ADR-0016):**
  - **web** (Root Directory `apps/web`): static Vite build. `vercel.json` rewrites `/api/*` to the API project's domain (proxied, so the browser stays same-origin and there's no CORS), then everything else to `/index.html` (SPA fallback).
  - **api** (Root Directory `apps/api`): the entry exports the Express app as one function. Put the function region next to the Supabase region.

## 8. Technology choices (summary)

Versions checked on npm on 2026-12-03 and pinned exactly in M0.

| Area | Choice | Note |
|---|---|---|
| Runtime | Node.js 24 LTS | Installed locally: v24.21.0 |
| Language | TypeScript 6.0.3 | 7.0 not yet supported by typescript-eslint (ADR-0001) |
| API | Express 5 | |
| ORM | Prisma 7.x (`@prisma/client` 7.10.1) + `@prisma/adapter-pg` | `prisma` CLI `latest` tag currently points at an 8.0 RC; pin CLI and client to the same 7.x. Raw SQL migrations for exclusion constraints. (ADR-0003) |
| Validation / contracts | Zod 4 | |
| Web | React 19, Vite 8, React Router, TanStack Query | |
| UI | Tailwind CSS 4, shadcn/ui | |
| Auth | Supabase Auth + `jose` for JWKS verification | |
| LLM | OpenAI Responses API via `openai` SDK | Model chosen at M5 (see AI_DESIGN §9) |
| Jobs | Postgres outbox drained after commit (`waitUntil`) + daily Vercel cron | ADR-0015 |
| Hosting | Vercel Hobby (two projects: web and API), Supabase (Postgres + Auth) | ADR-0014, ADR-0016 |
| Tests | Vitest, Supertest, Testcontainers or compose Postgres, Playwright (E2E, from M2) | |
