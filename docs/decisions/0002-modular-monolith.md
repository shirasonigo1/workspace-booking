# ADR-0002: Modular monolith

**Status:** Proposed · 2026-12-03

## Context
Booking, policy, approvals and budgets must change together in single transactions. The team is small and the brief asks to avoid microservices.

## Decision
One Express API process with modules (`identity`, `catalog`, `policy`, `booking`, `approvals`, `budget`, `calendar-sync`, `notifications`, `reporting`, `assistant`, `audit`). Each has `routes → service → repository`. Modules call each other only through services. An ESLint `no-restricted-paths` rule enforces that repositories are private to their module and that `assistant` cannot import the data layer. Background jobs run in the same process.

## Consequences
- Cross-module transactions are simple: services accept an optional transaction client.
- Boundaries hold through lint, not the network. They need review discipline.
- A module can be extracted later if it ever needs independent scaling. Calendar sync is the likeliest candidate.

## Alternatives
- Microservices: distributed transactions for booking + budget, plus far more infrastructure. Rejected.
- Layered monolith without modules: faster at first, but boundaries erode quickly.
