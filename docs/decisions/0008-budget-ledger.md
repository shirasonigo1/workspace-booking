# ADR-0008: Append-only budget ledger with reservations

**Status:** Proposed · 2026-12-03 (depends on D10–D15)

## Context
Budgets must be correct under concurrent bookings, auditable, and must handle pending approvals and cancellations.

## Decision
- `budgets` (one per group and period) plus an append-only `budget_ledger` with kinds `allocation`, `top_up`, `reserve`, `release_reservation`, `commit`, `refund` and `adjustment`. Balances (`allocated`, `reserved`, `committed`, `available`) come from a view.
- Pending items reserve their amount. Confirmation releases the reservation and commits in the same transaction. Rejection, expiry and cancellation release or refund.
- Every ledger write locks the budget row (`FOR UPDATE`) in the booking transaction. Over-budget detection happens under that lock.
- The app DB role has no UPDATE or DELETE on the ledger.

## Consequences
- Full history. Any balance can be reproduced and reconciled with bookings (invariant tests).
- The budget row lock serialises bookings against the same budget. That's acceptable at expected volumes. Monitor it.

## Alternatives
- Mutable balance column: simpler but not auditable, and drifts on bugs.
- Charging only on confirmation, with no reservations: lets pending requests overspend the budget.
