# ADR-0010: AI proposes, user confirms

**Status:** Proposed · 2026-12-03

## Context
The AI must not access the database directly or override permissions and policies [C]. LLMs can misread intent, dates and quantities.

## Decision
- The assistant's tools are read and preview only, plus `prepare_*_proposal`, which stores a non-binding proposal.
- Bookings are created, changed or cancelled only by the user pressing Confirm on a proposal card. That calls the same booking service as the manual flow, with the user's context.
- Tools call business services with the user's `RequestContext`. `orgId` and `userId` are never model-supplied.
- The assistant module is lint-blocked from importing Prisma or repositories.

## Consequences
- The worst outcome of a model error is a wrong *proposal* that the user sees before anything happens.
- One extra click compared with "fully autonomous" booking. That's an acceptable trade for trust and correctness.

## Alternatives
- Letting the model call a `create_booking` tool after asking "shall I?" in text: relies on model behaviour for safety. Rejected.
