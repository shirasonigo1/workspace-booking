# ADR-0019: Assistant data lives in a `conversations` module; how proposals are confirmed

**Status:** Proposed · 2026-12-05 · Built on branch `m5-ai-assistant` (T5.2); the owner accepts or changes it. Refines ARCHITECTURE.md §4 and AI_DESIGN.md §5.

## Context
ARCHITECTURE.md §4 lists `assistant_conversations`, `assistant_messages` and `assistant_proposals` as owned by the `assistant` module. ADR-0010 and the lint boundary (T5.9) forbid that module any database access: no Prisma, no repository, no `platform/db`. Both can't hold. Confirming a proposal also has to be done exactly once, although the user may click twice, retry, or confirm in two tabs.

## Decision
1. **A separate `conversations` module owns the three tables** (repository + service + routes). The `assistant` module (orchestrator, tools, hydration) calls its service like any other, so the lint boundary stays as it is. `conversations` may call the `booking` service.
2. **Confirm goes through the booking service with the user's context**, marked `actor: 'assistant'`, so the request's `source` is `assistant` and audit rows read "assistant, on behalf of the user".
   - New booking: `booking.create` with the idempotency key `proposal:<proposalId>`, whatever key the client sent. Any number of confirms of one proposal make one booking. The client's `Idempotency-Key` is still required (API.md §1).
   - Change: the proposal stores the item's `version` when it is made. A change made by hand since then wins (`409 VERSION_CONFLICT`).
   - Cancel: `booking.cancelItem`; a second cancel fails in the booking service.
   - A confirmed proposal replays its booking request (200). A confirm that fails re-reads the proposal and replays if a parallel confirm won.
   - After the booking is made, the proposal is marked `confirmed` with `result_request_id` whatever its status became meanwhile, because the booking exists.
3. **Edits apply to new bookings only** (`title`, `notes`, `budgetGroupId`, `items`). `override` is never allowed: the assistant does not bump (D2).
4. **Expiry is lazy** (ADR-0015): an open proposal past `expires_at` (30 min) reads as `expired` and is marked so when someone tries to confirm or discard it. No job.
5. **Only new bookings store a preview.** Change proposals have none until the booking service offers a preview for a change (T5.3 or later).

## Consequences
- The assistant module still cannot reach data except through services (ADR-0010 unchanged).
- Known gap: if the process stops after the booking is made but before the proposal is marked, and the proposal then expires, a later confirm says "expired" although the booking exists. The booking shows in My bookings; nothing is lost or doubled.
- Known gap: a discard racing a confirm can return `discarded` while the confirm still books; the proposal then ends `confirmed`.
