# ADR-0006: Extensible resource model with booking modes

**Status:** Proposed · 2026-12-03

## Context
Rooms, cars, equipment, catering "and other resources" behave differently. Adding a table per kind doesn't scale and needs code changes for each new kind.

## Decision
- `resource_types` carry a **booking mode** and an **attribute schema**. `resources` store `attributes jsonb`, validated against the type's schema in the service layer.
- Booking modes:
  - `exclusive`: one holding booking per resource per time range, enforced by an exclusion constraint.
  - `pooled`: `quantity` identical units, enforced by a locked sum check.
  - `order`: no time-slot clash, only lead time and optional daily capacity.
- The mode is copied onto each booking item at creation so the constraint can use it, and it's immutable on a type once resources exist.
- Common fields (capacity, quantity, location, price, buffers) are real columns. Only type-specific details go in JSON.

## Consequences
- New resource kinds are configuration, not code.
- Attribute filtering is done in SQL on JSONB. Add a GIN index if needed.
- Behaviour that doesn't fit the three modes (e.g. car mileage) needs a new mode or module later.

## Alternatives
- Table per resource kind: type-safe but rigid.
- Fully generic EAV: flexible but slow and hard to validate.
