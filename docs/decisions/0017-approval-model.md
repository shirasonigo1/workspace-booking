# ADR-0017: Approval model (one approval per item, soft rules need approval, side-by-side changes)

**Status:** Accepted · 2026-12-03 · Refines DATABASE.md §3.3–3.5 for M3 (product decisions D1, D6–D9)

## Context
D6 says any org admin approves, in one step, and nobody approves their own request. D7 lists the triggers (resource type, cost over a threshold, outside policy, over budget). D9 says a change to a confirmed booking needs approval again only if the new evaluation requires it. The first schema draft had one approval task per (item, rule), soft rules that need a separate `outside_policy` approval rule, and a replacement item that would collide with its own original on the exclusion constraint.

## Decision
1. **One approval task per booking item.** It stores every reason the item needs approval (`reasons`: `PolicyReason[]`). With one queue and any admin deciding (D6), per-rule tasks would only make an admin approve the same item several times. Unique on `booking_item_id`.
2. **Policy outcome per item:** any *deny* reason → `denied` (422, nothing created, D5). Otherwise any *approval* reason → `needs_approval` (item is `pending_approval`). Otherwise `allowed` (`confirmed`, D1).
   - Hard booking rules deny. **Soft booking rules always produce approval reasons** (same codes, e.g. `MAX_DURATION`, with `effect: 'needs_approval'`). Hard and soft rules are resolved separately, each with "most specific scope wins" per field.
   - **Approval rules** have two triggers: `always` (reason `APPROVAL_REQUIRED`) and `cost_over` with a threshold (reason `COST_OVER_THRESHOLD`, when the item price is strictly above it). Every matching rule applies (not only the most specific). `over_budget` is added automatically in M4, not configured.
3. **Hold:** `hold_expires_at = min(created + 48 h, starts_at)` (D1). Overdue holds expire lazily in every booking transaction and in the daily job (ADR-0015); the task becomes `expired` and the requester is notified either way.
4. **Deciding:** inside one transaction the item row is locked, then the task moves from `pending` with a conditional update, so a parallel approve and reject cannot both win. Approving or rejecting an overdue item returns 409 `INVALID_STATE` and expires it. The requester can't decide their own item (403), even as an org admin; an admin's own pending booking waits for another admin.
5. **Changes that need approval (D9):** a new `pending_approval` item is created in the same request with `replaces_item_id`; the original stays `confirmed`. On approval the original is cancelled (reason `replaced`); on rejection or expiry the original is untouched. One pending change per item at a time. To let the change overlap its own original but nothing else, items get a `slot_key` (the original's key is copied to its replacement) and the exclusion constraint adds `slot_key WITH <>`. Cancelling the original also cancels its pending change.

## Consequences
- The approvals queue is one row per item, and the reasons shown are exactly the policy reasons (API.md rule: UI shows `PolicyReason` text, never its own).
- A single org admin can't get their own approval-needing bookings approved. They can change the rule, or another admin approves.
- While a pooled item's change is pending, both the original and the change count against capacity. This is conservative and lasts at most 48 h.

## Alternatives
- One task per (item, rule): more rows and clicks, no benefit while there is one approval step and one approver pool.
- Soft rules that need a separate `outside_policy` approval rule: two settings for one intent; easy to misconfigure into "soft rule that does nothing".
- Moving a confirmed booking into `pending_approval` in place: the booking would be lost if the change were rejected.
