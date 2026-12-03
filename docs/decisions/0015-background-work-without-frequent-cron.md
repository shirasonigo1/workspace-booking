# ADR-0015: Background work without frequent cron

**Status:** Accepted · 2026-12-03 · Amends ADR-0009 (delivery mechanism only)

## Context
On Vercel Hobby (ADR-0014) scheduled jobs run at most daily. We had planned three every-minute workers: the outbox (calendar pushes, emails), hold expiry, and busy-time import.

## Decision
1. **Correctness never waits for a job.**
   - *Hold expiry:* every booking transaction first expires the pending items on the affected resources whose `hold_expires_at <= now()`, and releases their budget reservations, before inserting. Reads treat overdue holds as expired. A stale hold can never block a booking.
   - *Approval deciding:* approving an overdue item returns 409 `INVALID_STATE` and expires it.
2. **Side effects are sent right after the commit.** The request handler registers the outbox drain with Vercel's `waitUntil`, so the response returns immediately and the work finishes in the same invocation. Locally (Express server, Docker) the same function runs after the response.
3. **A daily job is the safety net.** It retries pending and failed outbox events, tidies expired holds, sends expiry notifications and runs calendar reconciliation. It is protected by a `CRON_SECRET` bearer check.
4. **Busy-time import from the (mock) calendar** happens on demand when availability for a linked resource is read and the cached import is older than N minutes. A webhook trigger comes with the real Google adapter.
5. **Outbox semantics from ADR-0009 are unchanged:** written in the booking transaction, at-least-once, idempotent handlers, `FOR UPDATE SKIP LOCKED`, dead after 10 attempts.

## Consequences
- A failed push can wait up to a day for retry. Admins see pending and failed sync in Integrations, with a "Retry now" button that calls the same drain.
- Moving to Vercel Pro (or any host with frequent cron) only adds a schedule. No code paths change.

## Alternatives
- External cron service hitting an endpoint every minute: works on Hobby but adds another service. Kept as an option.
- Vercel Pro: simplest, but costs money. Not needed for correctness.
