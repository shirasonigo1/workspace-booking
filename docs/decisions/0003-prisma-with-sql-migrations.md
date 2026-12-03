# ADR-0003: Prisma with hand-written SQL for constraints

**Status:** Proposed · 2026-12-03

## Context
Prisma was suggested. Our core invariants need Postgres features that Prisma's schema language can't express: `EXCLUDE USING gist`, `CHECK` constraints, partial unique indexes, and per-role grants.

## Decision
- Use Prisma ORM 7.x with `@prisma/adapter-pg` for schema, migrations, typed queries and interactive transactions.
- On 2026-12-03 the `prisma` CLI's npm `latest` tag pointed at an 8.0 release candidate, while `@prisma/client` latest was 7.10.1. Pin the CLI and client to the same stable 7.x.
- Constraints Prisma can't express are appended by hand to the generated migration SQL. Each one has a test proving it rejects the bad case.
- Row locks (`FOR UPDATE`, `SKIP LOCKED`) use `$queryRaw` inside repository functions, never in services.

## Consequences
- Productive typed data access for 90% of queries. The raw SQL is small, isolated and tested.
- `prisma migrate dev` drift detection must tolerate the hand-written parts. Verify at M0 that it does.

## Alternatives
- Drizzle ORM: closer to SQL with good constraint support. A viable fallback if Prisma's raw-SQL friction proves high.
- Kysely or raw `pg`: maximum control, more boilerplate.
