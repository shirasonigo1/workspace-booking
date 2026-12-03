# ADR-0005: Tenant isolation via org_id and composite foreign keys

**Status:** Proposed · 2026-12-03

## Context
The product requires organisation-level data isolation. Bugs in query filters are the most common cause of cross-tenant leaks.

## Decision
Three layers:
1. **Schema:** every tenant table has `org_id` and `unique (org_id, id)`. Every foreign key between tenant tables is composite `(org_id, x_id)`, so cross-tenant references are impossible.
2. **Code:** `orgId` comes only from the authenticated context. Every repository function takes `orgId` as a required parameter and includes it in every query. Lookups by ID in another org return 404.
3. **Tests:** each module has a cross-tenant test suite using a second seeded organisation.

Postgres row-level security is **deferred**. It's a candidate for hardening before onboarding external customers, via a session `SET app.org_id` inside transactions.

## Consequences
- Slightly wider indexes and keys.
- Correctness relies on layers 2 and 3 for reads. Layer 1 guarantees write integrity.

## Alternatives
- Database per tenant or schema per tenant: strong isolation, heavy operations. Not justified for MVP.
- RLS from day one: good defence in depth, but adds complexity with Prisma connection pooling. Deferred, not rejected.
