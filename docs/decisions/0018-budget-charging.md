# ADR-0018: Which budget pays, and what "no budget" means

**Status:** Accepted · 2026-12-04 · Refines ADR-0008 and DATABASE.md §3.6 for M4 (D10–D15)

## Context
ADR-0008 fixes the ledger. Some questions were still open:
- Which budget an item is charged to, when one request can span two periods.
- What happens when the paying group has no budget for that period.
- How locks are ordered against the booking locks.

DATABASE.md had `booking_requests.budget_id`. That can't work for a request whose items fall in different periods.

## Decision
1. **The request names a paying group** (`booking_requests.funding_group_id`; draft field `budgetGroupId`). The requester must be a member of it.
   - If the draft doesn't name one, the user's primary group pays; failing that, their only group.
   - Each priced item is charged to that group's budget for the period containing the item's start, using the **organisation's** time zone and budget period (D11). The item stores that budget (`booking_items.budget_id`).
   - Free items (price 0) never touch a budget.
2. **No budget means €0** (owner, 2026-12-04).
   - A priced item whose group has no budget for its period is over budget. It goes to approval with an `OVER_BUDGET` reason (D12).
   - The budget row is created on first charge, with nothing allocated, so the reservation has somewhere to live.
   - A priced item with no paying group at all is denied (`NO_BUDGET_GROUP`): there is nobody to charge.
3. **Over budget is decided under the budget lock.**
   - The preview shows the impact.
   - The booking transaction recomputes it after locking. An item that fits at preview time but not at commit time becomes pending; the budget is never overdrawn without an approval.
   - Items in one request are counted in order, so the second item sees what the first one used.
4. **Approval tops up any shortfall** (D12).
   - When an approved item doesn't fit in what is left of the allocation after what is already committed, a `top_up` for exactly the shortfall is written, followed by the `commit`, in the same transaction. Other items' reservations don't count here: each pending item tops up only its own overspend when it is approved, so a later rejection never leaves an unneeded top-up behind.
   - So committed never exceeds allocated after an approval (unless an admin adjusts the allocation down).
   - This applies whatever reason the item needed approval for. The approver has accepted the spend.
5. **Ledger effects per transition:**
   - new confirmed → `commit`
   - new pending → `reserve`
   - pending → confirmed → `release_reservation` (+ `top_up`) + `commit`
   - pending → rejected, expired or cancelled → `release_reservation`
   - confirmed → cancelled or bumped → `refund` (D14)
   - A confirmed item changed in place → `refund` of the old amount from the old budget, then `commit` of the new amount to the new budget. This happens only when the amount or budget changed, and over budget is checked with the old amount credited back.
   - A pending change (D9) reserves. When it is approved, the original is refunded before the change is checked and committed.
6. **Allocation happens once per budget.** `POST /admin/budgets` writes the `allocation` entry and refuses a second one with 409. After that, money is added with `top_up` (approved extra spend) or corrected with a signed `adjustment` (memo required).
7. **Lock order:** idempotency key → budget rows (by id) → items and resources.
   - Every write path learns its budget ids before taking item or resource locks. This includes the budgets of overdue holds it will expire and of bookings it may bump.
   - Every ledger write also locks its own budget. A budget learned late (an item changed by a concurrent request) is therefore still locked before it is written, only out of order; Postgres's deadlock detection covers that rare case.

## Consequences
- With budgets "on" for everyone, an organisation must allocate budgets before priced bookings stop needing approval. The seed allocates the demo groups' budgets.
- The invariant per budget: commits − refunds = the sum of `price_minor` over its confirmed items, and reserves − releases = the same over its holding pending items. A randomised test checks this (T4.3).
- `available` can go below zero while over-budget items are pending. That is the "reserved" the approver is asked to accept.

## Alternatives
- **Groups without a budget book freely** (opt-in budgets). Offered to the owner, who chose strict.
- **Charge the period of the booking date rather than the start:** simpler, but a December booking for January would spend December's money.
- **A `budget_id` on the request:** breaks on multi-period requests (see Context).
