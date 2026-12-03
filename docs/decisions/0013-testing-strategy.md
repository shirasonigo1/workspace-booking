# ADR-0013: Testing strategy

**Status:** Proposed · 2026-12-03

## Decision
| Layer | Tool | What |
|---|---|---|
| Pure logic | Vitest | policy, pricing, availability maths, time and DST, state machine. Table-driven. |
| Service + DB integration | Vitest + real Postgres (compose or Testcontainers) | transactions, constraints, locking, ledger invariants, cross-tenant isolation. Each test runs in its own transaction or schema. |
| API | Supertest | auth, validation, error envelope, role matrix |
| Concurrency | Vitest with parallel requests | double-booking, pooled capacity, approve/reject race |
| Frontend | Vitest + Testing Library | components and block renderers |
| End-to-end | Playwright against compose stack | happy paths per milestone |
| Assistant | Scripted fake model (CI) + live eval runner (on demand/nightly) | see AI_DESIGN §8 |

- No mocking of Postgres for anything involving constraints or transactions.
- A fake `Clock` everywhere time matters.
- CI runs everything except live model evals on every PR.

## Consequences
- Integration tests need Docker in CI and locally.
