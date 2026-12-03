# ADR-0009: Calendar sync via transactional outbox

**Status:** Accepted · 2026-12-03. Delivery mechanism amended by [ADR-0015](0015-background-work-without-frequent-cron.md). The MVP provider is a mock Google adapter (D16, D18).

## Context
Bookings must reach external calendars reliably. Calling the provider inside the booking transaction would couple our availability to theirs. Calling it after the commit would lose events on crashes.

## Decision
- The booking transaction inserts `outbox_events` (`calendar.push` / `calendar.delete`) with a dedupe key.
- An in-process worker claims events with `FOR UPDATE SKIP LOCKED` and calls the provider adapter, retrying with exponential backoff. After 10 attempts an event is marked `dead` and shown to admins.
- Pushes are idempotent. Our booking item id is stored on the external event, and `external_event_map` records the mapping.
- Inbound: busy times from linked calendars are imported (webhook trigger plus periodic incremental poll) into `external_busy_blocks`. A nightly reconciliation does a full compare.
- Our system is the source of truth. Inbound edits to our events are not applied (D17), and conflicts are surfaced, never auto-resolved.
- The same outbox carries notification and email events.

## Consequences
- At-least-once delivery with idempotent handlers. No extra infrastructure.
- If the API runs several replicas, `SKIP LOCKED` keeps workers safe.

## Alternatives
- pg-boss: a feature-rich Postgres queue. Reasonable if our needs grow. The hand-rolled poller is enough for MVP.
- Redis/BullMQ, SQS: extra infrastructure, rejected for MVP.
