# Architectural Decision Records

Format: Context → Decision → Consequences → Alternatives considered. Status is one of `Proposed`, `Accepted`, `Superseded by ADR-xxxx`.
All ADRs below are **Proposed** until the specification is approved. A changed decision gets a new ADR that supersedes the old one. Old ADRs are not edited.

| # | Title | Status |
|---|---|---|
| [0001](0001-monorepo-npm-workspaces.md) | Monorepo with npm workspaces | Proposed |
| [0002](0002-modular-monolith.md) | Modular monolith | Proposed |
| [0003](0003-prisma-with-sql-migrations.md) | Prisma with hand-written SQL for constraints | Proposed |
| [0004](0004-auth-supabase-identity-app-authorisation.md) | Supabase Auth for identity, app-owned authorisation | Accepted |
| [0005](0005-tenant-isolation.md) | Tenant isolation via org_id and composite foreign keys | Proposed |
| [0006](0006-resource-model-booking-modes.md) | Extensible resource model with booking modes | Proposed |
| [0007](0007-conflict-prevention-exclusion-constraint.md) | Conflict prevention with a Postgres exclusion constraint | Accepted |
| [0008](0008-budget-ledger.md) | Append-only budget ledger with reservations | Accepted |
| [0009](0009-calendar-sync-outbox.md) | Calendar sync via transactional outbox | Accepted (amended by 0015) |
| [0010](0010-ai-proposes-user-confirms.md) | AI proposes, user confirms | Proposed |
| [0011](0011-structured-ui-blocks.md) | Structured UI blocks shared by AI and manual flows | Proposed |
| [0012](0012-hosting.md) | Netlify frontend, containerised API, managed Postgres | Superseded by 0014 |
| [0013](0013-testing-strategy.md) | Testing strategy | Proposed |
| [0014](0014-hosting-vercel-supabase-netlify.md) | API on Vercel, Postgres on Supabase, web on Netlify | Accepted (web part superseded by 0016) |
| [0015](0015-background-work-without-frequent-cron.md) | Background work without frequent cron | Accepted |
| [0016](0016-web-on-vercel.md) | Web app on Vercel too (replaces Netlify) | Accepted |
| [0017](0017-approval-model.md) | Approval model: one approval per item, soft rules need approval, side-by-side changes | Accepted |
| [0018](0018-budget-charging.md) | Which budget pays; no budget means €0; lock order | Accepted |
| [0019](0019-assistant-storage-module.md) | Assistant data in a `conversations` module; confirming proposals once | Proposed |
