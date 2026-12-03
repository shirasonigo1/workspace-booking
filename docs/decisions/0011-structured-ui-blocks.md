# ADR-0011: Structured UI blocks shared by AI and manual flows

**Status:** Proposed · 2026-12-03

## Context
The assistant must return responses that React renders as cards, calendars and confirmation forms [C]. Free-form model JSON or markdown is brittle.

## Decision
- A Zod discriminated union `AssistantBlock` lives in `packages/shared`. Its JSON Schema is sent to the Responses API as a strict `text.format` json_schema. The reply is re-validated with Zod on the server.
- Blocks carry **IDs, not facts**. The server hydrates them from services before responding, so prices, availability, reasons and balances are never model-generated.
- The frontend renders blocks with the same domain components as the manual flows (`ResourceCard`, `AvailabilityGrid`, `BookingDraftCard`, `PolicyOutcome`, `BudgetMeter`).

## Consequences
- One rendering path, consistent UX, and testable without a model.
- Adding a block type means a schema change, a renderer and eval cases.

## Alternatives
- Markdown-only responses: can't drive interactive forms.
- Model-generated UI code: unsafe and unpredictable.
