# Roadmap — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-03
Each milestone ends with something runnable and demonstrable. The deterministic core (M1–M4) comes before the assistant (M5), so the AI has real services to call.

```mermaid
flowchart LR
  M0["M0 Foundation"] --> M1["M1 Identity & catalog admin"]
  M1 --> M2["M2 Manual booking"]
  M2 --> M3["M3 Policy & approvals"]
  M3 --> M4["M4 Budgets"]
  M4 --> M5["M5 AI assistant"]
  M2 --> M6["M6 Calendar sync"]
  M4 --> M7["M7 Reporting, email & release hardening"]
  M5 --> M7
  M6 --> M7
```

M6 depends only on M2, so it can run in parallel with M3–M5 if a second developer is available.

| Milestone | Outcome (demo) | Includes | Decisions needed before start |
|---|---|---|---|
| **M0 Foundation** | `docker compose up` + `npm run dev` gives a logged-in user an empty app shell. CI is green. | npm workspaces; shared Zod package; Express skeleton (config, errors, logging, health); Prisma + Postgres + first migration (orgs, users, roles, groups); Supabase JWT verification; request context and tenancy guard; Vite/React/Tailwind/shadcn shell with login; Dockerfile and compose; GitHub Actions CI; seed script | Docker runtime installed locally; Supabase project (or local Supabase CLI) |
| **M1 Identity & catalog admin** | An admin creates users, groups, locations, resource types (3 modes) and resources. An employee browses the catalog. | Admin users/groups/roles; locations, types with attribute builder, resources; access grants; catalog read APIs filtered by grants; cross-tenant tests | D19, D21 (defaults OK) |
| **M2 Manual booking** | An employee books room + equipment + catering in one request. Overlaps are impossible. Modify and cancel work. | Availability (exclusive/pooled/order), preview, create (atomic), list, modify, cancel; exclusion constraint + pooled locking; idempotency; booking rules (hard); in-app notifications; Playwright smoke test; **first staging deploy** | D1–D5, D9, **D23 (hosting)** |
| **M3 Policy & approvals** | A booking over the threshold goes to pending. The approver approves or rejects. Holds expire. | Approval rules, soft rules → `outside_policy`, approval tasks and queue, hold-expiry sweeper, policy simulator, policy reasons everywhere, audit log | D6–D8 |
| **M4 Budgets** | Bookings reserve and commit against group budgets. Over-budget goes to approval. Balances reconcile. | Budgets, ledger, balances view, reserve/commit/release/refund, over-budget approval → top-up, budget pages, invariant tests | D10–D15 |
| **M5 AI assistant** | "Room for 6 tomorrow at 10 with coffee" becomes a proposal card that the user confirms. | Orchestrator, tools, proposals, UI blocks, hydration, assistant UI (home + drawer), rate limits, transcript retention, eval set and runner, model selection ADR | D25; model choice |
| **M6 Calendar sync** | Bookings appear in Google room calendars. External meetings block availability. Failures are visible and retried. | Provider adapter (Google), OAuth connection, resource links, outbox worker, busy import (webhook + poll), reconciliation, sync conflicts screen | D16–D18 |
| **M7 Reporting, email & hardening** | Admin sees utilisation and spend and exports CSV. Emails are sent. Production deploy. | Reports + CSV, email provider adapter, notification preferences (basic), security review, load test of booking path, backups/restore runbook, production deploy | D26, D25 |

## Definition of done (every milestone)
- Acceptance criteria in `TASKS.md` are met and demonstrated on a running build, not just in unit tests.
- New invariants have tests that prove the database or service rejects the bad case.
- Cross-tenant test added for every new tenant table or endpoint.
- Docs updated (API, DATABASE, ADR if a decision changed).
- CI green; no new lint warnings.
