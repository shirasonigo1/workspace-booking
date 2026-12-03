# ADR-0007: Conflict prevention with a Postgres exclusion constraint

**Status:** Accepted · 2026-12-03 (D1, D2, D3 decided)

## Context
Double booking is the worst failure for this product. Application-level "check then insert" has a race window under concurrency.

## Decision
- `booking_items.period tstzrange` is `[starts_at, ends_at)`. There are no buffers (D3), and back-to-back bookings are allowed.
- `EXCLUDE USING gist (org_id WITH =, resource_id WITH =, period WITH &&) WHERE (booking_mode='exclusive' AND status IN ('pending_approval','confirmed'))`
- Pending items hold the slot (D1). This is optimistic concurrency, as the owner asked: no lock is taken for exclusive resources, and the losing insert fails on the constraint.
- Expired holds are expired lazily inside the booking transaction before the insert (ADR-0015), so a stale hold never blocks a booking.
- Admin bump (D2): overlapping holding items are cancelled in the same transaction before the insert.
- Violation `23P01` is mapped to HTTP 409 `BOOKING_CONFLICT` with the conflicting item index.
- Pooled resources use `SELECT … FOR UPDATE` on the resource rows, in id order, followed by a quantity sum. External busy blocks are checked under the same lock.

## Consequences
- Correct under any concurrency for exclusive resources, proven by a parallel-request test.
- Requires the `btree_gist` extension, which is available on all mainstream managed Postgres.
- External busy blocks are protected by the service check, not the constraint. A race with a late import is surfaced as a sync conflict.

## Alternatives
- Serializable isolation plus retries: works, but couples correctness to retry logic everywhere.
- Advisory locks per resource: fine for pooled resources, weaker guarantee for exclusive ones.
