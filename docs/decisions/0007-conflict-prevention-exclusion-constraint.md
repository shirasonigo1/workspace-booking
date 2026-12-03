# ADR-0007: Conflict prevention with a Postgres exclusion constraint

**Status:** Proposed · 2026-12-03 (depends on D1, D3)

## Context
Double booking is the worst failure for this product. Application-level "check then insert" has a race window under concurrency.

## Decision
- `booking_items.blocked_period tstzrange` includes the resource's buffers.
- `EXCLUDE USING gist (org_id WITH =, resource_id WITH =, blocked_period WITH &&) WHERE (booking_mode='exclusive' AND status IN ('pending_approval','confirmed'))`
- Pending items hold the slot (working assumption D1). If D1 changes, only the `WHERE` list and the expiry logic change.
- Violation `23P01` is mapped to HTTP 409 `BOOKING_CONFLICT` with the conflicting item index.
- Pooled resources use `SELECT … FOR UPDATE` on the resource rows, in id order, followed by a quantity sum. External busy blocks are checked under the same lock.

## Consequences
- Correct under any concurrency for exclusive resources, proven by a parallel-request test.
- Requires the `btree_gist` extension, which is available on all mainstream managed Postgres.
- External busy blocks are protected by the service check, not the constraint. A race with a late import is surfaced as a sync conflict.

## Alternatives
- Serializable isolation plus retries: works, but couples correctness to retry logic everywhere.
- Advisory locks per resource: fine for pooled resources, weaker guarantee for exclusive ones.
