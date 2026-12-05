# Roadmap — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-05
Each milestone ends with something runnable and demonstrable. The deterministic core (M1–M4) comes before the assistant (M5), so the AI has real services to call.

```mermaid
flowchart LR
  M0["M0 Foundation"] --> M1["M1 Identity & catalog admin"]
  M1 --> M2["M2 Manual booking"]
  M2 --> M3["M3 Policy & approvals"]
  M3 --> M4["M4 Budgets"]
  M4 --> M5["M5 AI assistant"]
  M2 --> M6["M6 Calendar sync (mock)"]
  M4 --> M7["M7 Reporting, email & release hardening"]
  M5 --> M7
  M6 --> M7
```

M6 depends only on M2, so it can run in parallel with M3–M5 if a second developer is available.

All product decisions were recorded on 2026-12-03 (PRODUCT.md §7). The last column lists what each milestone implements from them.

| Milestone | Outcome (demo) | Includes | Decisions applied |
|---|---|---|---|
| **M0 Foundation** ✅ (2026-12-03, CI deferred) | `npm run dev` gives a signed-in user the app shell | npm workspaces; shared Zod package; Express skeleton; Prisma + Postgres; Supabase JWT verification; tenancy guard; Vite/React/Tailwind/shadcn shell with login; Dockerfile and compose; seed | D22, D24 |
| **M1 Identity & catalog admin** ✅ (2026-12-03, local; Playwright moved to M2) | An admin creates users, groups, locations, resource types (3 modes) and resources. An employee browses only what they may book. | Admin users/groups/roles (drop `approver` role, D6); locations, types with attribute builder, resources; access grants; catalog APIs filtered by grants; cross-tenant tests | D6 (roles), D19, D21, D24 |
| **M2 Manual booking** ✅ (2026-12-03, local; deployed 2026-12-04 with T2.11) | An employee books room + equipment + catering in one request. Overlaps are impossible. Modify, cancel and admin bump work. (First deploy moved to after M4, D29.) | Availability, preview, atomic create, list, modify, cancel; exclusion constraint (no buffers) + pooled locking; admin override/bump; idempotency; hard booking rules; in-app notifications; outbox drained after commit; Playwright smoke | D1–D5, D9, D23 |
| **M3 Policy & approvals** ✅ (2026-12-04, local) | A booking over the threshold goes to pending. An org admin approves or rejects. Expired holds never block. | Approval rules (rooms instant by default), soft rules, approval queue for org admins, lazy hold expiry + daily tidy job, policy simulator, audit log | D1, D6–D8 |
| **M4 Budgets** ✅ (2026-12-04; first deploy live 2026-12-04, smoke-tested by owner 2026-12-05) | Bookings reserve and commit against group budgets. Over-budget goes to admin approval. Balances reconcile. **Then the first deploy** (T2.11, D29): web and API on Vercel, DB on Supabase. | Budgets, ledger, balances, reserve/commit/release/refund, over-budget approval → top-up, budget pages, invariant tests | D10–D15 |
| **M5 AI assistant** (T5.1–T5.7 deployed 2026-12-05; T5.8 evals open) | "Room for 6 tomorrow at 10 with coffee" becomes a proposal card that the user confirms. | Orchestrator, tools, proposals, UI blocks, hydration, assistant UI, DB-backed rate limits, eval set, model selection ADR. No retention job (D25). | D25; model choice |
| **M6 Calendar sync (mock Google)** | Bookings appear in the mock Google room calendar and as invites on the requester's mock calendar. External mock events block availability. Failures are visible and retried. | Provider interface + **mock Google adapter** with failure injection, resource links, outbox delivery, busy import, reconciliation, sync conflicts screen, mock calendar viewer for admins | D16–D18 |
| **M7 Reporting, email & hardening** | Admin sees utilisation and spend and exports CSV. Emails are sent through Google. | Reports + CSV, **Gmail adapter** behind `EmailSender`, security review, load test of booking path, backups runbook, production deploy | D26 |

## Definition of done (every milestone)
- Acceptance criteria in `TASKS.md` are met and demonstrated on a running build, not just in unit tests.
- New invariants have tests that prove the database or service rejects the bad case.
- Cross-tenant test added for every new tenant table or endpoint.
- Docs updated (API, DATABASE, ADR if a decision changed).
- CI green; no new lint warnings.
